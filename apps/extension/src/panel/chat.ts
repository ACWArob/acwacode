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
import { readSharedPage, type SharedPage, sharedPageBlock } from "@t3tools/shared/sharedPage";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import * as DateTime from "effect/DateTime";

import { draftBriefing, type DraftKind, proposeNote } from "./draft.ts";
import { pendingQuestions, replyCommand } from "./replies.ts";

const PANEL = "(Sent from the kotrai Chrome panel.";
const BROWSER_HINT =
  "For anything smaller, answer or act as usual: if I ask you to do something in my browser, use the browser_* tools from T3 Code: browser_open, then work from browser_read, and call browser_done when finished. If a step needs me, such as a login, password, code, CAPTCHA or download, call browser_done with keepOpen true and tell me what to do.";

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
  const sent = shared ? `${typed}\n\n${sharedPageBlock(shared, newId().slice(0, 8))}` : typed;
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
  const command = replyCommand({ thread, projection, text: answering ? typed : body, newId });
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

const BRIEFING = /\n\n\((?:Sent from the kotrai Chrome panel\.|kotrai browser task:)[\s\S]*$/;
const PAGE = /(?:^|\n\n)Page: (\S+)(?:\nSelected text:\n((?:> [^\n]*(?:\n|$))+))?$/;

const DRAFT_ASKED = /\(Sent from the kotrai Chrome panel\. Draft only: (plan|tasks)\./;

/** A user message as the user wrote it: without the agent briefing, with its page set apart. */
export function readUserMessage(message: string) {
  // The shared block comes out first: nothing a page says may pass for a briefing.
  const sent = readSharedPage(message);
  const asked = DRAFT_ASKED.exec(sent.text)?.[1] as DraftKind | undefined;
  const draft = asked && { draft: asked };
  const shown = sent.text.replace(BRIEFING, "").trimEnd();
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
      return { type: "user", id, ...readUserMessage(item.text) };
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

/** Messages in order, with each run of tool calls between them folded into one group. */
export function chatRows(projection: OrchestrationV2ThreadProjection | null): Array<ChatRow> {
  const rows: Array<ChatRow> = [];
  let steps: Array<ChatStep> | null = null;
  for (const { item } of projection?.visibleTurnItems ?? []) {
    const step = stepOf(item);
    if (step !== null) {
      if (steps === null) {
        steps = [];
        rows.push({ type: "steps", id: step.id, steps });
      }
      steps.push(step);
      continue;
    }
    const row = rowOf(item);
    if (row === null) continue;
    steps = null;
    rows.push(row);
  }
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
