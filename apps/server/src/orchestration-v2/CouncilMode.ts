import {
  CommandId,
  isProviderAvailable,
  MessageId,
  type ModelSelection,
  type OrchestrationV2Command,
  type ServerProvider,
} from "@t3tools/contracts";
import { isActionRequest } from "@t3tools/shared/actionRequest";
import {
  handoffTask,
  readHandoffPhrase,
  splitHandoffHint,
  withHandoffHint,
} from "@t3tools/shared/localHandoff";
import { Effect } from "effect";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { classifyHandoff } from "../textGeneration/handoffClassifier.ts";
import { localGemmaReady } from "../textGeneration/localGemma.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

type MessageDispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
type MessagePost = Extract<OrchestrationV2Command, { readonly type: "message.post" }>;

// Kept equal to the web composer's group turn text so both clients fold these the same way.
export const COUNCIL_TURN_TEXT =
  "↳ Your turn in the group: do the part of the message above meant for you, if any, and answer building on the earlier replies.";

// Lets any client, including ones without kotrai's agent picker, start a council by message.
const COUNCIL_ON = /^(council|council on|council mode|start council)$/;
const COUNCIL_OFF = /^(solo|council off|stop council|end council)$/;

/** "council" turns the mode on and "solo" turns it off; anything else is an ordinary message. */
export function councilToggle(text: string): "on" | "off" | null {
  const words = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "");
  if (COUNCIL_ON.test(words)) return "on";
  if (COUNCIL_OFF.test(words)) return "off";
  return null;
}

/** The mode is whatever the caller's latest "council" or "solo" note set. */
export function councilActive(
  messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role !== "user") continue;
    const toggle = councilToggle(message.text);
    if (toggle !== null) return toggle === "on";
  }
  return false;
}

// Matches the web client's auto-routing reserve: council is optional, so it keeps the last 15%.
const COUNCIL_USAGE_LIMIT = 85;

// Claude answers last so it can pull the others together.
const COUNCIL_SEATS = [
  { driver: "codex", model: /\bsol\b/i },
  { driver: "antigravity", model: null },
  { driver: "claudeAgent", model: /opus/i },
] as const;

function isReady(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    isProviderAvailable(provider) &&
    provider.status !== "error" &&
    provider.status !== "disabled" &&
    provider.auth.status !== "unauthenticated"
  );
}

/** The seat's preferred model on its ready provider, among models under `usageLimit` percent. */
function seatSelection(
  providers: ReadonlyArray<ServerProvider>,
  seat: { readonly driver: string; readonly model: RegExp | null },
  usageLimit: number,
): ModelSelection | null {
  const provider = providers.find(
    (candidate) => candidate.driver === seat.driver && isReady(candidate),
  );
  if (!provider) return null;
  const usable = provider.models.filter(
    (candidate) =>
      !(provider.usageLimits?.windows ?? []).some(
        (window) =>
          window.usedPercent >= usageLimit &&
          (window.modelIds === undefined || window.modelIds.includes(candidate.slug)),
      ),
  );
  const preferred = seat.model;
  const model =
    (preferred && usable.find((candidate) => preferred.test(candidate.slug))) ||
    usable.find((candidate) => candidate.isDefault) ||
    usable[0];
  return model ? { instanceId: provider.instanceId, model: model.slug } : null;
}

/** One seat per subscription agent that is installed, signed in and ready, Claude last. */
export function councilMembers(providers: ReadonlyArray<ServerProvider>): Array<ModelSelection> {
  // A model nearly out of usage sits this one out, so council never drains it.
  return COUNCIL_SEATS.flatMap((seat) => {
    const selection = seatSelection(providers, seat, COUNCIL_USAGE_LIMIT);
    return selection ? [selection] : [];
  });
}

// "switch open": the prepaid open model carries out the steps the lead agent gave, for when the
// subscription agents are out of usage. The next message goes back to Claude.
const SWITCH_OPEN = /^\s*(switch open|switch to open|open model|use open)\b/i;

export const OPEN_EXECUTOR_HINT =
  "(Switch open: you're the hands. Do the steps the lead agent asked for in its latest message above, exactly as written and in order, plus anything the user added here. Don't plan or add steps of your own. Stop and report if a step is missing, unclear, fails, or needs a password or code you weren't given. Finish with a short report: what you ran and what happened.)";

const isSwitchOpen = (text: string) => SWITCH_OPEN.test(text);

// OpenCode's own models (its free ones included) and OpenRouter models: the open-model executors.
const OPEN_MODEL = /^(opencode|openrouter)\//;

const isOpenModel = (selection: ModelSelection | undefined) =>
  selection !== undefined && OPEN_MODEL.test(selection.model);

/** The open model that takes over on "switch open": OpenCode's default open model first. */
function openExecutor(providers: ReadonlyArray<ServerProvider>): ModelSelection | null {
  for (const provider of providers) {
    if (!isReady(provider)) continue;
    const models = provider.models.filter((model) => OPEN_MODEL.test(model.slug));
    const model = models.find((candidate) => candidate.isDefault) ?? models[0];
    if (model) return { instanceId: provider.instanceId, model: model.slug };
  }
  return null;
}

/** Whether the caller's previous message handed the thread to the open model. */
function switchedOpenLast(
  messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
): boolean {
  const last = messages.findLast((message) => message.role === "user");
  return last !== undefined && isSwitchOpen(last.text);
}

// Starts the hint the web composer adds to a split message; its agents are already chosen.
const CONTROLLER_HINT_START = "(kotrai split this message";

/** Only a message the caller typed takes part: not steers, continuations, tasks or group turns. */
function isPlainSend(command: MessageDispatch): boolean {
  return (
    command.guestMessageId === undefined &&
    command.senderThreadId === undefined &&
    command.linkedSender === undefined &&
    command.scheduledTaskId === undefined &&
    command.notification === undefined &&
    command.delegatedCompletion === undefined &&
    command.restartContinuationOfRunId === undefined &&
    command.usageLimitContinuationOfRunId === undefined &&
    command.manualContinuationOfRunId === undefined &&
    command.steerFollowUpOfRunId === undefined &&
    command.usageLimitRecoveryRequestId === undefined &&
    command.deliveryIntent !== "steer" &&
    command.deliveryIntent !== "restart" &&
    command.dispatchMode.type !== "steer_active" &&
    command.dispatchMode.type !== "restart_active" &&
    !command.text.trimStart().startsWith("@") &&
    !command.text.startsWith("↳") &&
    !command.text.includes(CONTROLLER_HINT_START)
  );
}

// The local chat agent's tool-using model: it works in the thread's folder.
const LOCAL_AGENT_MODEL = "local-agent";

function localAgent(providers: ReadonlyArray<ServerProvider>): ModelSelection | null {
  const provider = providers.find(
    (candidate) =>
      isReady(candidate) && candidate.models.some((model) => model.slug === LOCAL_AGENT_MODEL),
  );
  return provider ? { instanceId: provider.instanceId, model: LOCAL_AGENT_MODEL } : null;
}

// The local chat agent's models that only talk; they cannot run or change anything.
const CHAT_ONLY_MODEL = /^(gemma-basic|gemma-assisted|qwen-deep|basic:.+)$/;

/**
 * The tool-using model a message should go to instead of `selection`, or null to leave it: the
 * local agent while LM Studio answers, otherwise Claude Sonnet.
 */
export const toolModelFor = Effect.fn("CouncilMode.toolModelFor")(function* (
  selection: ModelSelection,
  text: string,
  attachments: ReadonlyArray<{ readonly type: string }> = [],
) {
  if (!CHAT_ONLY_MODEL.test(selection.model) || !isActionRequest(text)) return null;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const providers = yield* registry.getProviders;
  const local = localAgent(providers);
  // The local agent reads text only, so a picture goes to Sonnet.
  const hasImage = attachments.some((attachment) => attachment.type === "image");
  if (!hasImage && local !== null && (yield* localGemmaReady)) return local;
  const sonnet = seatSelection(providers, { driver: "claudeAgent", model: /sonnet/i }, 100);
  return sonnet !== null && /sonnet/i.test(sonnet.model) ? sonnet : local;
});

/** The message rewritten for the local agent, or null when it is not a hand-off. */
const planHandoff = Effect.fn("CouncilMode.planHandoff")(function* (
  command: MessageDispatch,
  providers: ReadonlyArray<ServerProvider>,
) {
  const phrase = readHandoffPhrase(command.text);
  if (phrase.type === "no") return null;
  const executor = localAgent(providers);
  if (executor === null) return null;
  if (phrase.type === "maybe" && !(yield* classifyHandoff(command.text))) return null;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { projection } = yield* threads.getThreadSnapshotWindow(command.threadId, {
    rowLimit: 400,
  });
  const task = handoffTask({
    pronoun: phrase.type === "yes" ? phrase.pronoun : "that",
    rest: phrase.type === "yes" ? phrase.rest : command.text,
    lastAgentMessage:
      projection.messages.findLast((message) => message.role === "assistant")?.text ?? null,
  });
  return task === null
    ? null
    : { ...command, modelSelection: executor, text: withHandoffHint(command.text, task) };
});

/** The model to return to when the message before this one was handed to the local agent. */
function modelBeforeHandoff(
  command: MessageDispatch,
  projection: {
    readonly messages: ReadonlyArray<{ readonly role: string; readonly text: string }>;
    readonly runs: ReadonlyArray<{
      readonly ordinal: number;
      readonly modelSelection: ModelSelection;
    }>;
  },
): ModelSelection | null {
  const last = projection.messages.findLast((message) => message.role === "user");
  if (command.modelSelection?.model !== LOCAL_AGENT_MODEL || !last) return null;
  if (!splitHandoffHint(last.text).sent) return null;
  return (
    projection.runs
      .toSorted((left, right) => right.ordinal - left.ordinal)
      .find((run) => run.modelSelection.model !== LOCAL_AGENT_MODEL)?.modelSelection ?? null
  );
}

export type CouncilPlan =
  | { readonly type: "pass" }
  | { readonly type: "toggle"; readonly note: MessagePost }
  | { readonly type: "reroute"; readonly command: MessageDispatch }
  | {
      readonly type: "council";
      readonly main: MessageDispatch;
      readonly followers: ReadonlyArray<MessageDispatch>;
    };

/**
 * "council" and "solo" become notes that switch the mode. While it is on, each message goes to
 * the first agent and queues a turn for every other one, the way an @all message does.
 */
export const planCouncil = Effect.fn("CouncilMode.planCouncil")(function* (
  command: MessageDispatch,
) {
  if (!isPlainSend(command)) return { type: "pass" } satisfies CouncilPlan;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const handoff = yield* planHandoff(command, yield* registry.getProviders);
  if (handoff !== null) return { type: "reroute", command: handoff } satisfies CouncilPlan;
  if (isSwitchOpen(command.text)) {
    const executor = openExecutor(yield* registry.getProviders);
    if (!executor) return { type: "pass" } satisfies CouncilPlan;
    return {
      type: "reroute",
      command: {
        ...command,
        modelSelection: executor,
        text: `${command.text}\n\n${OPEN_EXECUTOR_HINT}`,
      },
    } satisfies CouncilPlan;
  }
  if (councilToggle(command.text) !== null) {
    const note: MessagePost = {
      type: "message.post",
      createdBy: command.createdBy,
      creationSource: command.creationSource,
      commandId: command.commandId,
      threadId: command.threadId,
      messageId: command.messageId,
      text: command.text,
      attachments: command.attachments,
      ...(command.context ? { context: command.context } : {}),
    };
    return { type: "toggle", note } satisfies CouncilPlan;
  }
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { projection } = yield* threads.getThreadSnapshotWindow(command.threadId, {
    rowLimit: 400,
  });
  const providers = yield* registry.getProviders;
  // Clients without a picker would keep sending to a one-off model; hand the thread back.
  const back =
    modelBeforeHandoff(command, projection) ??
    (switchedOpenLast(projection.messages) && isOpenModel(command.modelSelection)
      ? seatSelection(providers, COUNCIL_SEATS[2], 100)
      : null);
  const members =
    back === null && councilActive(projection.messages) ? councilMembers(providers) : [];
  const council = members.length > 1;
  if (!council && isActionRequest(command.text)) {
    const tool = yield* toolModelFor(
      back ?? command.modelSelection ?? projection.thread.modelSelection,
      command.text,
      command.attachments,
    );
    if (tool !== null) {
      return {
        type: "reroute",
        command: { ...command, modelSelection: tool },
      } satisfies CouncilPlan;
    }
  }
  if (back !== null) {
    return { type: "reroute", command: { ...command, modelSelection: back } } satisfies CouncilPlan;
  }
  const [first, ...rest] = members;
  if (!first || rest.length === 0) return { type: "pass" } satisfies CouncilPlan;
  const {
    titleSeed: _titleSeed,
    sourcePlanRef: _sourcePlanRef,
    freshContext: _freshContext,
    context: _context,
    ...turn
  } = command;
  return {
    type: "council",
    main: { ...command, modelSelection: first },
    followers: rest.map((modelSelection, index) => ({
      ...turn,
      // Derived ids keep a retried send from queuing the council twice.
      commandId: CommandId.make(`${command.commandId}:council:${index + 1}`),
      messageId: MessageId.make(`${command.messageId}:council:${index + 1}`),
      text: COUNCIL_TURN_TEXT,
      attachments: [],
      modelSelection,
      dispatchMode: { type: "queue_after_active" },
    })),
  } satisfies CouncilPlan;
});

/**
 * Sends a message from a client, applying council mode and "switch open". Only client sends go through here, so
 * agents, scheduled tasks and replays never start a council.
 */
export const dispatchWithCouncil = Effect.fn("CouncilMode.dispatchWithCouncil")(function* <A, E, R>(
  command: OrchestrationV2Command,
  dispatch: (command: OrchestrationV2Command) => Effect.Effect<A, E, R>,
) {
  if (command.type !== "message.dispatch") return yield* dispatch(command);
  const plan = yield* planCouncil(command);
  if (plan.type === "pass") return yield* dispatch(command);
  if (plan.type === "toggle") return yield* dispatch(plan.note);
  if (plan.type === "reroute") return yield* dispatch(plan.command);
  const result = yield* dispatch(plan.main);
  for (const follower of plan.followers) {
    yield* dispatch(follower).pipe(
      Effect.catchCause((cause) => Effect.logWarning("A council turn was not queued.", cause)),
    );
  }
  return result;
});
