import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { openNoteSheet } from "../components/chat/ComposerNotesButton";
import { updateDetail } from "../components/updates/updateDetail";
import { orderUpdates, threadUpdate } from "../components/updates/updates.logic";
import { useUpdateReply, useUpdatesState } from "../components/updates/useUpdates";
import { newMessageId, newThreadId } from "../lib/utils";
import {
  loadThreadProjection,
  readProject,
  readProjects,
  readThreadShell,
  readVisibleThreadShells,
} from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useUiStateStore } from "../uiStateStore";
import { type LiveActions, quizPrompt } from "./geminiLive.logic";

const MAX_UPDATES = 30;
const MAX_REPLY_CHARS = 4000;

/** What a Live call may do, run with the same commands and permissions as the app's own buttons. */
export function useLiveActions(currentThread: () => ScopedThreadRef): LiveActions {
  const reply = useUpdateReply();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);

  const find = (id: string) => {
    const ref = id === "current" ? currentThread() : parseScopedThreadKey(id);
    const thread = ref && readThreadShell(ref);
    if (!ref || !thread) throw new Error("I can’t find that thread.");
    return { ref, thread };
  };

  const sendMessage = async (id: string, message: string) => {
    const { ref, thread } = find(id);
    if (thread.hasPendingApprovals || thread.hasPendingUserInput)
      throw new Error("That thread is waiting on an approval or an answer. Open it to respond.");
    const result = await reply.startTurn(
      {
        key: scopedThreadKey(ref),
        at: Date.now(),
        ref,
        thread,
        status: threadRuntimeIsActive(thread.runtime) ? "Running" : "Done",
      },
      message,
    );
    if (result._tag === "Failure") throw new Error("The message could not be sent.");
    return { sent: true, thread: thread.title };
  };

  return {
    sendMessage,
    readUpdates: async () => {
      const visits = useUiStateStore.getState().threadLastVisitedAtById;
      const entries = orderUpdates(
        readVisibleThreadShells().flatMap((thread) => threadUpdate(thread, visits)),
        useUpdatesState.getState().seen,
      );
      return {
        total: entries.length,
        updates: entries.slice(0, MAX_UPDATES).map(({ key, status, thread }) => ({
          id: key,
          status,
          title: thread.title,
          project: readProject(thread)?.title ?? "",
        })),
      };
    },
    readThread: async (id) => {
      const { ref, thread } = find(id);
      const loaded = await loadThreadProjection(ref);
      if (!loaded) throw new Error("That thread did not load.");
      const status = threadUpdate(thread, {})[0]?.status ?? "Done";
      const { message, request } = updateDetail(status, loaded.projection);
      return {
        title: thread.title,
        status,
        latestReply: message?.text.slice(0, MAX_REPLY_CHARS) ?? "No reply yet.",
        ...(request ? { asking: request } : {}),
      };
    },
    startThread: async (name, message) => {
      const wanted = name.toLowerCase();
      const projects = readProjects();
      const exact = projects.filter((project) => project.title.toLowerCase() === wanted);
      const named = exact.length
        ? exact
        : projects.filter((project) => project.title.toLowerCase().includes(wanted));
      // The same project on two machines means the call's own machine.
      const here = named.filter(
        (project) => project.environmentId === currentThread().environmentId,
      );
      const matches = here.length ? here : named;
      const [project] = matches;
      if (!project || matches.length > 1)
        throw new Error(
          `Say which project: ${(matches.length ? matches : projects).map((p) => p.title).join(", ")}.`,
        );
      const current = readThreadShell(currentThread());
      // The project's newest thread has settings that work on its machine.
      const template =
        readVisibleThreadShells()
          .filter(
            (thread) =>
              thread.environmentId === project.environmentId && thread.projectId === project.id,
          )
          .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ??
        (current?.environmentId === project.environmentId ? current : null);
      if (!template) throw new Error("Start the first thread in that project from the app.");
      const threadId = newThreadId();
      const createdAt = new Date().toISOString();
      const { modelSelection, runtimeMode, interactionMode } = template;
      const title = message.slice(0, 60);
      const result = await startTurn({
        environmentId: project.environmentId,
        input: {
          threadId,
          message: { messageId: newMessageId(), role: "user", text: message, attachments: [] },
          modelSelection,
          titleSeed: title,
          runtimeMode,
          interactionMode,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection,
              runtimeMode,
              interactionMode,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag === "Failure") throw new Error("The thread could not be started.");
      return {
        started: true,
        id: scopedThreadKey(scopeThreadRef(project.environmentId, threadId)),
        project: project.title,
      };
    },
    quizOnNoteSheet: async (topic) => {
      openNoteSheet(find("current").ref);
      await sendMessage("current", quizPrompt(topic));
      return {
        started: true,
        note: "The chat's agent is writing the questions on the note sheet.",
      };
    },
  };
}
