import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { RuntimeRequestId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { newMessageId } from "../../lib/utils";
import { useUiStateStore } from "../../uiStateStore";
import { useVisibleThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import {
  applyLoggedVerdicts,
  markUpdatesSeen,
  orderUpdates,
  runsToJudge,
  threadUpdate,
  type UpdateSeenBefore,
  undoUpdatesSeen,
} from "./updates.logic";

type UpdatesView = "feed" | "cards" | "inbox";

interface UpdatesState {
  seen: Record<string, number>;
  view: UpdatesView;
  setView: (view: UpdatesView) => void;
  undo: UpdateSeenBefore[] | null;
  dismiss: (...entries: { key: string; at: number }[]) => void;
  restore: () => void;
}

export const useUpdatesState = create<UpdatesState>()(
  persist(
    (set) => ({
      seen: {},
      view: "feed",
      setView: (view) => set({ view }),
      undo: null,
      dismiss: (...entries) => set(({ seen }) => markUpdatesSeen(seen, entries)),
      restore: () =>
        set(({ seen, undo }) => (undo ? { seen: undoUpdatesSeen(seen, undo), undo: null } : {})),
    }),
    {
      name: "t3-updates-seen",
      partialize: ({ seen, view }) => ({ seen, view }),
      // Version 0 saved its default view, Cards, whether or not anyone picked it, or none.
      version: 1,
      migrate: (stored) => {
        const state = stored as Pick<UpdatesState, "seen" | "view">;
        return { ...state, view: state.view === "inbox" ? "inbox" : "feed" };
      },
    },
  ),
);

// A run's verdict doesn't change, so it holds while newer runs load or push it past the cap.
const knownLogged = new Set<string>();
const runKey = (threadKey: string, runId: string | undefined) => `${threadKey}:${runId}`;

// Keyed by the serialized request, so the same finished runs share one set of queries.
const loggedRunsAtom = Atom.family((request: string) =>
  Atom.make((get) => {
    for (const [environmentId, runs] of JSON.parse(request) as ReturnType<typeof runsToJudge>) {
      const result = get(orchestrationEnvironment.loggedRuns({ environmentId, input: { runs } }));
      // An older or unreachable server answers nothing, and its runs stay "Done".
      const answered = new Set(Option.getOrUndefined(AsyncResult.value(result))?.threadIds);
      for (const { threadId, runId } of runs) {
        if (answered.has(threadId)) {
          knownLogged.add(runKey(scopedThreadKey({ environmentId, threadId }), runId));
        }
      }
    }
    return new Set(knownLogged);
  }),
);

export function useUpdates() {
  const threads = useVisibleThreadShells();
  const seen = useUpdatesState((state) => state.seen);
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const entries = orderUpdates(
    threads.flatMap((thread) => threadUpdate(thread, localVisits)),
    seen,
  );
  const verdicts = useAtomValue(loggedRunsAtom(JSON.stringify(runsToJudge(entries))));
  const logged = new Set(
    entries
      .filter((entry) => verdicts.has(runKey(entry.key, entry.thread.latestRun?.runId)))
      .map((entry) => entry.key),
  );
  return orderUpdates(applyLoggedVerdicts(entries, logged), seen);
}

export type UpdateEntry = ReturnType<typeof useUpdates>[number];

/** The two ways a reply leaves Updates: a new turn, or the answer to a pending question. */
export function useUpdateReply() {
  const start = useOrchestrationCommand(threadEnvironment.startTurn);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  return {
    startTurn: ({ ref, thread, status }: UpdateEntry, text: string) =>
      start({
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: status === "Running" ? "queue" : "start",
          createdAt: new Date().toISOString(),
        },
      }),
    answer: (
      { ref }: UpdateEntry,
      requestId: RuntimeRequestId,
      answers: Record<string, string | string[]>,
    ) =>
      respond({
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, requestId, answers },
      }),
  };
}
