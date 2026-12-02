import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { KeepWorkingSession } from "./keepWorking.logic";

export const KEEP_WORKING_STORAGE_KEY = "t3code:keep-working:v1";

const isSession = Schema.is(KeepWorkingSession);

/** The running keep-working session, persisted so a reload picks it up where it stopped. */
export const useKeepWorkingStore = create<{ readonly session: KeepWorkingSession | null }>()(
  persist((): { readonly session: KeepWorkingSession | null } => ({ session: null }), {
    name: KEEP_WORKING_STORAGE_KEY,
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
    version: 1,
    merge: (persisted) => {
      const session = (persisted as { readonly session?: unknown } | null)?.session;
      return { session: isSession(session) ? session : null };
    },
  }),
);
