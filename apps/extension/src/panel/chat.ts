/** The Chat view's logic: where a message goes, and what a streaming thread shows. */
import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { turnItemIsWorkspacePreparation } from "@t3tools/client-runtime/state/turn-item-presentation";
import {
  CommandId,
  isListedThreadLineage,
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProjectId,
  type RuntimeMode,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { isChatOnlyModel } from "@t3tools/shared/chatOnlyModel";
import {
  readAttachedContext,
  readSharedPage,
  type SharedPage,
  sharedPageBlock,
  withoutSharedPage,
} from "@t3tools/shared/sharedPage";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import * as DateTime from "effect/DateTime";

import type { BrowserAction } from "../actions.ts";
import { draftBriefing, type DraftKind, proposeNote } from "./draft.ts";
import { pendingQuestions, replyCommand } from "./replies.ts";

const PANEL = "(Sent from the kotrai Chrome panel.";
const BROWSER_HINT =
  "For anything smaller, answer or act as usual: if I ask you to do something in my browser, do it yourself with the browser_* tools from T3 Code, never another browser: browser_open, then work from browser_read, then browser_click, browser_type, browser_select or browser_scroll, and call browser_done when finished. If a step needs me, such as a login, password, code, CAPTCHA or download, call browser_done with keepOpen true and tell me what to do.";

const BRIEFING = /\n\n\((?:Sent from the kotrai Chrome panel\.|kotrai browser task:)[\s\S]*$/;

const TITLE_MAX_CHARS = 60;

export type ChatTarget =
  | {
      readonly thread: OrchestrationV2ThreadShell;
      readonly projection: OrchestrationV2ThreadProjection | undefined;
    }
  | {
      readonly thread: null;
      /** Chosen before sending, so the shared tab can be given to it first. */
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly runtimeMode: RuntimeMode;
    };

export type ChatSend =
  | {
      readonly type: "launch";
      readonly threadId: ThreadId;
      readonly input: OrchestrationV2ThreadLaunchInput;
    }
  | {
      readonly type: "command";
      readonly threadId: ThreadId;
      readonly command: OrchestrationV2Command;
    };

/**
 * A message from the composer: a new thread, a message or steer into an existing one, or the
 * answer to the question it is waiting on.
 */
export function chatSend(input: {
  readonly target: ChatTarget;
  readonly text: string;
  readonly context?: string;
  /** The tab being shared, which goes along with the message. */
  readonly shared: SharedPage | null;
  readonly model: ModelSelection;
  /** Ask for a draft to start by hand, instead of having the agent do it. */
  readonly draft?: DraftKind | undefined;
  /** The agents a draft may name, as `agentList` words it. */
  readonly agents: string;
  readonly newId: () => string;
}): ChatSend {
  const { target, shared, model, draft, agents, newId } = input;
  const typed = input.text.trim();
  const contextual = input.context ? `${typed}\n\n${input.context}` : typed;
  const sent = shared
    ? `${contextual}\n\n${sharedPageBlock(shared, newId().slice(0, 8))}`
    : contextual;
  const body = draft ? `${sent}\n\n${draftBriefing(draft, agents)}` : sent;

  if (target.thread === null) {
    const { threadId } = target;
    // The server reroutes a chat-only model's action requests by reading the words, so none are
    // added. A shared tab brings its own instructions for acting on it.
    const hint = `${PANEL} ${proposeNote(agents)}${shared ? "" : `\n${BROWSER_HINT}`})`;
    const hinted = draft || isChatOnlyModel(model.model) ? body : `${body}\n\n${hint}`;
    return {
      type: "launch",
      threadId,
      input: {
        commandId: CommandId.make(newId()),
        creationSource: "web",
        threadId,
        projectId: target.projectId,
        title: typed.split("\n")[0]!.slice(0, TITLE_MAX_CHARS).trim() || "New chat",
        generateTitle: true,
        modelSelection: model,
        runtimeMode: target.runtimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: { text: hinted, attachments: [] },
      },
    };
  }

  const { thread, projection } = target;
  const answering = pendingQuestions(thread, projection).length > 0;
  // A chat begun elsewhere has never been told about the browser, and its agent needs telling once.
  // The local agent forgets across restarts, and offers the browser only to a message naming it.
  const told =
    shared !== null ||
    draft !== undefined ||
    isChatOnlyModel(model.model) ||
    (model.model !== "local-agent" &&
      (projection?.visibleTurnItems ?? []).some(
        ({ item }) => item.type === "user_message" && BRIEFING.test(item.text),
      ));
  const replying = told ? body : `${body}\n\n${PANEL} ${BROWSER_HINT})`;
  const command = replyCommand({
    thread,
    projection,
    text: answering ? typed : replying,
    newId,
  });
  const switched =
    model.instanceId !== thread.modelSelection.instanceId ||
    model.model !== thread.modelSelection.model;
  return {
    type: "command",
    threadId: thread.id,
    command:
      command.type === "message.dispatch" && switched
        ? { ...command, modelSelection: model }
        : command,
  };
}

const PAGE = /(?:^|\n\n)Page: (\S+)(?:\nSelected text:\n((?:> [^\n]*(?:\n|$))+))?$/;

const DRAFT_ASKED = /\(Sent from the kotrai Chrome panel\. Draft only: (plan|tasks)\./;

/** A user message as the user wrote it: without the agent briefing, with its page set apart. */
export function readUserMessage(message: string) {
  // The shared block comes out first: nothing a page says may pass for a briefing.
  const sent = readSharedPage(message);
  const asked = DRAFT_ASKED.exec(sent.text)?.[1] as DraftKind | undefined;
  const draft = asked && { draft: asked };
  const shown = withoutSharedPage(sent.text).replace(BRIEFING, "").trimEnd();
  if (sent.page) return { text: shown.trim(), page: sent.page, ...draft };
  const page = PAGE.exec(shown);
  if (page === null) return { text: shown, ...draft };
  const quoted = page[2]?.trimEnd().replace(/^> /gm, "").length ?? 0;
  return { text: shown.slice(0, page.index).trim(), page: { url: page[1]!, quoted }, ...draft };
}

export interface ThreadView {
  readonly projection: OrchestrationV2ThreadProjection | null;
  /** The server sent only the latest part of a long thread. */
  readonly partial: boolean;
  readonly latestLocalTurnOrdinal: number | null;
}

export const emptyThreadView: ThreadView = {
  projection: null,
  partial: false,
  latestLocalTurnOrdinal: null,
};

/** One item of `subscribeThread`, applied the way kotrai's own client applies it. */
export function applyThreadItem(
  view: ThreadView,
  item: OrchestrationV2ThreadStreamItem,
): ThreadView {
  if (item.kind === "snapshot") {
    return {
      projection: item.projection,
      partial: item.hasMoreHistory === true || (item.historyCursor ?? null) !== null,
      latestLocalTurnOrdinal: item.latestLocalTurnOrdinal ?? null,
    };
  }
  if (item.kind !== "event") return view;
  const { event } = item;
  if (event.type === "thread.deleted" && event.threadId === view.projection?.thread.id) {
    return emptyThreadView;
  }
  const projection = applyOrchestrationV2ProjectionEvent(
    view.projection,
    event,
    view.partial
      ? { partialTimeline: true, latestLocalTurnOrdinal: view.latestLocalTurnOrdinal }
      : undefined,
  );
  if (projection === view.projection) return view;
  const ordinal = view.partial && event.type === "turn-item.updated" ? event.payload.ordinal : null;
  return {
    ...view,
    projection,
    latestLocalTurnOrdinal:
      ordinal !== null && ordinal > (view.latestLocalTurnOrdinal ?? -1)
        ? ordinal
        : view.latestLocalTurnOrdinal,
  };
}

export interface ChatStep {
  readonly id: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly state: "running" | "done" | "failed";
}

export type ChatRow =
  | {
      readonly type: "user";
      readonly context: ReadonlyArray<{ readonly id: string; readonly label: string }>;
      readonly id: string;
      readonly text: string;
      readonly page?: { readonly url: string; readonly title?: string; readonly quoted: number };
      readonly draft?: DraftKind;
    }
  | {
      readonly type: "agent";
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
    }
  | { readonly type: "steps"; readonly id: string; readonly steps: ReadonlyArray<ChatStep> }
  | {
      readonly type: "question";
      readonly id: string;
      readonly requestId: RuntimeRequestId;
      readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
    }
  | { readonly type: "error" | "notice"; readonly id: string; readonly text: string };

const stepState = (status: OrchestrationV2TurnItem["status"]): ChatStep["state"] => {
  if (status === "failed") return "failed";
  return status === "running" || status === "pending" || status === "waiting" ? "running" : "done";
};

const hostOf = (input: unknown) => {
  const url = (input as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return undefined;
  return url.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0];
};

// T3 Code's own, as each provider names them; another MCP server's browser is not the extension's.
const BROWSER_CALL =
  /(?:^|t3-code(?:__|[._]))browser_(?:open|read|click|type|select|scroll|upload|wait|done|screenshot)\b/;
// How far apart the server's clock and the extension's may put one call.
const CLOCK_SLACK_MS = 2_000;

/** A script that calls tools, as OpenCode runs them: which it called, once it has. */
const scriptOf = (item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>) => {
  const code = (item.input as { code?: unknown } | null)?.code;
  if (typeof code !== "string") return undefined;
  const calls = (item.output as { metadata?: { toolCalls?: Array<{ tool?: unknown }> } } | null)
    ?.metadata?.toolCalls;
  return { code, tools: (calls ?? []).map((call) => String(call.tool)) };
};

/** A call to the user's browser, which the extension's own log tells better. */
const isBrowserCall = (item: OrchestrationV2TurnItem) => {
  if (item.type !== "dynamic_tool") return false;
  const script = scriptOf(item);
  if (script) return /t3-code\W+browser_/.test(script.code);
  return BROWSER_CALL.test(item.toolName ?? item.title ?? "");
};

/** Whether a logged line tells of this call. One refused before it reached Chrome has none. */
const isLogged = (item: OrchestrationV2TurnItem, actions: ReadonlyArray<BrowserAction>) => {
  if (!isBrowserCall(item) || !item.startedAt) return false;
  const from = DateTime.toEpochMillis(item.startedAt) - CLOCK_SLACK_MS;
  const ended = item.completedAt ?? (item.status === "running" ? null : item.updatedAt);
  const to = ended ? DateTime.toEpochMillis(ended) + CLOCK_SLACK_MS : Number.POSITIVE_INFINITY;
  return actions.some((action) => action.at >= from && action.at <= to);
};

const stepOf = (item: OrchestrationV2TurnItem): ChatStep | null => {
  const state = stepState(item.status);
  const step = (label: string, detail?: string): ChatStep => ({
    id: item.id,
    label,
    detail,
    state,
  });
  switch (item.type) {
    case "command_execution":
      // Setting up the folder is kotrai's own step, not something the agent chose to do.
      return turnItemIsWorkspacePreparation(item) ? null : step("Ran", item.input.split("\n")[0]);
    case "file_change":
      return step("Changed a file", item.fileName.split("/").at(-1));
    case "file_search":
    case "web_search":
      return step(item.title ?? "Searched");
    case "subagent":
      return step(item.title ?? "Delegated work");
    case "dynamic_tool": {
      const script = scriptOf(item);
      if (script) {
        const used = script.tools.flatMap((name) => /browser_(\w+)/.exec(name)?.[1] ?? []);
        return used.length > 0
          ? step(`Browser: ${used.join(", ")}`)
          : step(script.code.includes("search(") ? "Looked up its tools" : "Ran a script");
      }
      const tool = resolveT3McpToolDefinition(item.toolName, item.input);
      if (tool === null) return step(item.title ?? item.toolName ?? "Used a tool");
      const [, running, completed, what] = tool.labels;
      return step(
        `${state === "running" ? running : completed} ${what}`,
        tool.icon === "browser" ? hostOf(item.input) : undefined,
      );
    }
    default:
      return null;
  }
};

const rowOf = (item: OrchestrationV2TurnItem): ChatRow | null => {
  const { id } = item;
  switch (item.type) {
    case "user_message":
      return {
        type: "user",
        id,
        ...readUserMessage(item.text),
        context: [
          ...readAttachedContext(item.text),
          ...(item.attachments ?? []).map(({ id, name }) => ({ id, label: name })),
        ],
      };
    case "assistant_message":
      return item.text ? { type: "agent", id, text: item.text, streaming: item.streaming } : null;
    case "proposed_plan":
      return { type: "agent", id, text: item.markdown, streaming: item.streaming };
    case "user_input_request":
      return { type: "question", id, requestId: item.requestId, questions: item.questions };
    case "error":
      return { type: "error", id, text: item.failure.message };
    case "system_notice":
      return { type: "notice", id, text: item.message };
    case "secret_request":
    case "link_request":
      return { type: "notice", id, text: "The agent asked for something only kotrai can show." };
    default:
      return null;
  }
};

/**
 * Messages in order, with each run of tool calls between them folded into one group. Where the
 * extension logged what an agent did in the browser, its lines stand in for the agent's calls.
 */
export function chatRows(
  projection: OrchestrationV2ThreadProjection | null,
  actions: ReadonlyArray<BrowserAction> = [],
): Array<ChatRow> {
  const rows: Array<ChatRow> = [];
  let steps: Array<ChatStep> | null = null;
  const add = (step: ChatStep) => {
    if (steps === null) {
      steps = [];
      rows.push({ type: "steps", id: step.id, steps });
    }
    steps.push(step);
  };
  let logged = 0;
  const addLoggedBefore = (at: number) => {
    for (; logged < actions.length && actions[logged]!.at < at; logged += 1) {
      const { id, label, detail, state } = actions[logged]!;
      add({ id, label, detail, state });
    }
  };
  for (const { item } of projection?.visibleTurnItems ?? []) {
    if (isLogged(item, actions)) continue;
    const step = stepOf(item);
    const row = step === null ? rowOf(item) : null;
    if (step === null && row === null) continue;
    if (actions.length > 0) {
      const at = item.startedAt ?? item.updatedAt;
      addLoggedBefore(DateTime.toEpochMillis(at));
    }
    if (step !== null) add(step);
    else {
      steps = null;
      rows.push(row!);
    }
  }
  addLoggedBefore(Number.POSITIVE_INFINITY);
  return rows;
}

const activeAt = (thread: OrchestrationV2ThreadShell) =>
  DateTime.toEpochMillis(thread.latestUserMessageAt ?? thread.createdAt);

/** Every project's threads, most recently talked in first. */
export function recentChats(shell: OrchestrationV2ShellSnapshot, query: string, limit: number) {
  const projects = new Map(shell.projects.map((project) => [project.id, project.title]));
  const wanted = query.trim().toLowerCase();
  return shell.threads
    .filter((thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage))
    .map((thread) => ({
      thread,
      project: projects.get(thread.projectId) ?? "",
      at: activeAt(thread),
    }))
    .filter(
      ({ thread, project }) =>
        !wanted || `${thread.title} ${project}`.toLowerCase().includes(wanted),
    )
    .sort((left, right) => right.at - left.at)
    .slice(0, limit);
}
