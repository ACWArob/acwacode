/** Sending a message from any composer: to an open chat, or to a new one. */
import {
  ChatAttachmentId,
  type ChatAttachment,
  type ModelSelection,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { loadPairing } from "../server.ts";
import { rememberChat } from "../chats.ts";
import type { HostState } from "../host.ts";
import { readSession, SESSION, tellWorker } from "../messages.ts";
import { contextText, shareCurrent } from "./context.ts";
import { readTabPdf } from "./contextCapture.ts";
import { chatSend } from "./chat.ts";
import { agentList, type DraftKind } from "./draft.ts";
import { browserProblem, defaultSelection } from "./models.ts";
import { pendingQuestions } from "./replies.ts";
import { isSharingHere, type PanelTab } from "./ShareTab.tsx";
import { newId, stop } from "./ui.tsx";
import type { Server } from "./useServer.ts";

/** Anything that sets a thread going, so Stop all covers it from its first moment. */
export async function deliver(
  threadId: ThreadId,
  /** When the user pressed send. */
  startedAt: number,
  work: () => Promise<unknown>,
) {
  await rememberChat(threadId);
  await work();
  if (((await readSession<number>(SESSION.stoppedAll)) ?? 0) >= startedAt) {
    await stop({ type: "stop", threadIds: [threadId] });
  }
}

export async function sendChat(input: {
  readonly server: Server;
  readonly host: HostState | undefined;
  /** The panel's window, when the message may carry the tab shared in it. */
  readonly tab: PanelTab | null;
  /** The open chat, or null for a new one. */
  readonly chat: {
    readonly thread: OrchestrationV2ThreadShell;
    readonly projection: OrchestrationV2ThreadProjection | undefined;
  } | null;
  readonly text: string;
  readonly model: ModelSelection;
  /** For a new chat; empty for no project. */
  readonly projectId?: string;
  /** Ask for a draft to start by hand, instead of having the agent do it. */
  readonly draft?: DraftKind;
}): Promise<ThreadId> {
  const startedAt = Date.now();
  const { server, host, tab, chat, draft } = input;
  const client = server.client!;
  const threadId = chat?.thread.id ?? ThreadId.make(newId());
  const target = chat ?? {
    thread: null,
    threadId,
    projectId: input.projectId
      ? ProjectId.make(input.projectId)
      : (await Effect.runPromise(client[WS_METHODS.projectsEnsureScratch]({}))).projectId,
    runtimeMode: server.config!.settings.defaultRuntimeMode,
  };
  // An answer to the agent's question is just the words.
  const answering = chat !== null && pendingQuestions(chat.thread, chat.projection).length > 0;
  if (tab && !tab.loaded) throw new Error("Wait for the panel to finish loading.");
  const active = tab?.active;
  const url = active?.url ?? "";
  const pdf = tab?.pdfSource;
  const includeCurrent = tab && shareCurrent(tab.automatic, tab.draft.override);
  let shared = null;
  const chips = answering ? [] : (tab?.draft.chips ?? []);
  if (
    !answering &&
    includeCurrent &&
    active?.id !== undefined &&
    tab.windowId !== undefined &&
    (pdf || /^https?:/i.test(url))
  ) {
    if (pdf && tab.draft.range === "") throw new Error("Enter a PDF page range.");
    const pdfPage = pdf ? await readTabPdf(pdf, active.title || url, tab.draft.range ?? "") : null;
    const page = pdfPage && { ...pdfPage, url: pdf!, selection: "" };
    if (/^https?:/i.test(url)) {
      if (!isSharingHere(host, tab) || host?.shared?.tabId !== active.id) {
        const reason = await tellWorker({
          type: "share",
          tabId: active.id,
          windowId: tab.windowId,
        });
        if (reason !== "") throw new Error(reason || "Could not share the current tab.");
      }
      shared = await tellWorker({
        type: "sendShared",
        threadId,
        windowId: tab.windowId,
        tabId: active.id,
        url,
        page,
      });
      if (!shared) throw new Error("The current tab changed. Try again.");
      shared = { ...shared, selection: "" };
    } else if (page) {
      shared = page;
    }
  } else if (!answering && tab && isSharingHere(host, tab)) {
    await tellWorker({ type: "unshare", windowId: tab.windowId });
  }
  const drafter = draft && browserProblem(input.model) ? defaultSelection(server.config) : null;
  const sent = chatSend({
    target,
    text: input.text,
    context: contextText(chips),
    shared,
    model: drafter ?? input.model,
    draft,
    agents: agentList(server.config),
    newId,
  });
  // The worker refuses a drafting chat the browser, so this lands before the message does.
  const lock = (on: boolean) => tellWorker({ type: "drafting", threadId, on });
  const wasDrafting = answering ? false : await lock(draft !== undefined);
  if (typeof wasDrafting !== "boolean") throw new Error("The extension is not ready. Try again.");
  try {
    await deliver(threadId, startedAt, async () => {
      const messageId =
        sent.type === "command" && sent.command.type === "message.dispatch"
          ? sent.command.messageId
          : MessageId.make(newId());
      const attachments: ChatAttachment[] = [];
      const files = chips.flatMap(({ file }) => (file ? [file] : []));
      if (files.length) {
        const pairing = await loadPairing();
        if (!pairing) throw new Error("Reconnect the extension to attach files.");
        for (const { dataUrl, ...file } of files) {
          const minted = await Effect.runPromise(
            client[WS_METHODS.attachmentsCreateUploadUrl](file),
          );
          const uploadUrl = new URL(minted.relativeUrl, pairing.httpBaseUrl);
          if (uploadUrl.origin !== new URL(pairing.httpBaseUrl).origin)
            throw new Error("Invalid attachment destination.");
          const blob = await (await fetch(dataUrl)).blob();
          const uploaded = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": file.mimeType },
            body: blob,
            credentials: "omit",
            redirect: "error",
          });
          if (!uploaded.ok) throw new Error(`Could not attach ${file.name}.`);
          attachments.push({
            ...file,
            type: file.type ?? "image",
            id: ChatAttachmentId.make(minted.attachmentId),
          });
        }
      }
      if (sent.type === "command") {
        await Effect.runPromise(
          client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](
            sent.command.type === "message.dispatch"
              ? { ...sent.command, attachments }
              : sent.command,
          ),
        );
      } else {
        await Effect.runPromise(
          client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            ...sent.input,
            initialMessage: { ...sent.input.initialMessage!, messageId, attachments },
          }),
        );
      }
    });
  } catch (error) {
    // A message that did not arrive must not hand a draft still being written the browser.
    if (wasDrafting && !draft) await lock(true);
    throw error;
  }
  if (!answering) tab?.setDraft({ chips: [] });
  return threadId;
}
