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
  setUpdateSeen,
  threadUpdate,
  type UpdateSeenBefore,
  undoUpdatesSeen,
} from "./updates.logic";

type UpdatesView = "feed" | "cards" | "inbox";

interface UpdateRowState {
  replying?: boolean;
  expanded?: boolean;
  draft?: string;
  /** Choices made on a pending question, with the question they belong to. */
  picked?: { requestId: string; values: Record<string, string | string[]> } | undefined;
}

interface UpdatesState {
  seen: Record<string, number>;
  view: UpdatesView;
  setView: (view: UpdatesView) => void;
  /** What the user is in the middle of; kept here because a new status remounts the row. */
  rows: Record<string, UpdateRowState>;
  editRow: (key: string, change: UpdateRowState) => void;
  undo: UpdateSeenBefore[] | null;
  dismiss: (...entries: { key: string; at: number }[]) => void;
  restore: () => void;
  putBack: (before: UpdateSeenBefore) => void;
  /** Updates hidden while their reply can still be undone. Never saved: unsent means unseen. */
  held: Record<string, true>;
  hold: (key: string) => void;
  release: (key: string) => void;
}

export const useUpdatesState = create<UpdatesState>()(
  persist(
    (set) => ({
      seen: {},
      view: "feed",
      setView: (view) => set({ view }),
      rows: {},
      editRow: (key, change) =>
        set(({ rows }) => ({ rows: { ...rows, [key]: { ...rows[key], ...change } } })),
      undo: null,
      // A row that leaves comes back closed, with its unsent draft.
      dismiss: (...entries) =>
        set(({ seen, rows }) => {
          const closed = { ...rows };
          for (const { key } of entries) {
            const draft = rows[key]?.draft;
            if (draft) closed[key] = { draft };
            else delete closed[key];
          }
          return { ...markUpdatesSeen(seen, entries), rows: closed };
        }),
      restore: () =>
        set(({ seen, undo }) => (undo ? { seen: undoUpdatesSeen(seen, undo), undo: null } : {})),
      putBack: (before) => set(({ seen }) => ({ seen: setUpdateSeen(seen, before), undo: null })),
      held: {},
      hold: (key) => set(({ held }) => ({ held: { ...held, [key]: true } })),
      release: (key) =>
        set(({ held }) => {
          const { [key]: _, ...rest } = held;
          return { held: rest };
        }),
    }),
    {
      name: "t3-updates-seen",
      partialize: ({ seen, view }) => ({ seen, view }),
      // Older versions saved Cards, by default or by choice; the redesigned Feed replaces it once.
      version: 2,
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
  const held = useUpdatesState((state) => state.held);
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const entries = orderUpdates(
    // A held reply keeps its thread off the list whatever happens to it, so it can't go twice.
    threads.flatMap((thread) => threadUpdate(thread, localVisits)).filter(({ key }) => !held[key]),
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

/** The ways a reply leaves Updates: a new turn, or answering a pending question or approval. */
export function useUpdateReply() {
  const start = useOrchestrationCommand(threadEnvironment.startTurn);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const decide = useOrchestrationCommand(threadEnvironment.respondToApproval);
  return {
    approve: ({ ref }: UpdateEntry, requestId: RuntimeRequestId) =>
      decide({
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, requestId, decision: "accept" },
      }),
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
