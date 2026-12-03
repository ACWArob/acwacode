import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useUiStateStore } from "../../uiStateStore";
import { useVisibleThreadShells } from "../../state/entities";
import { orderUpdates, setUpdateSeen, threadUpdate } from "./updates.logic";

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

export function useUpdates() {
  const threads = useVisibleThreadShells();
  const seen = useUpdatesState((state) => state.seen);
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  return orderUpdates(
    threads.flatMap((thread) => threadUpdate(thread, localVisits)),
    seen,
  );
}
