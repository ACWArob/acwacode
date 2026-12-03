import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useUiStateStore } from "../../uiStateStore";
import { useVisibleThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import {
  applyLoggedVerdicts,
  orderUpdates,
  runsToJudge,
  setUpdateSeen,
  threadUpdate,
} from "./updates.logic";

interface UpdatesState {
  seen: Record<string, number>;
  undo: { key: string; at: number | undefined } | null;
  dismiss: (entry: { key: string; at: number }) => void;
  restore: () => void;
}

export const useUpdatesState = create<UpdatesState>()(
  persist(
    (set) => ({
      seen: {},
      undo: null,
      dismiss: (entry) =>
        set(({ seen }) => ({
          seen: setUpdateSeen(seen, entry),
          undo: { key: entry.key, at: seen[entry.key] },
        })),
      restore: () =>
        set(({ seen, undo }) => (undo ? { seen: setUpdateSeen(seen, undo), undo: null } : {})),
    }),
    { name: "t3-updates-seen", partialize: ({ seen }) => ({ seen }) },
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
