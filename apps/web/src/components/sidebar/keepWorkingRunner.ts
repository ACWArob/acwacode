import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { newMessageId } from "../../lib/utils";
import { threadProjectionRead } from "../../state/orchestration";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { lastWorkingSelection } from "../chat/composerNoteMode";
import {
  decideNudge,
  KEEP_WORKING_INTERVAL_MS,
  KEEP_WORKING_MESSAGE,
  KEEP_WORKING_NEXT_MESSAGE,
  KEEP_WORKING_PROBE_MESSAGE,
  keepWorkingSkipReason,
  type KeepWorkingSession,
  lastAssistantText,
  noteKeepWorkingSkip,
  recordKeepWorkingRun,
} from "./keepWorking.logic";
import { KEEP_WORKING_STORAGE_KEY, useKeepWorkingStore } from "./keepWorkingStore";

export function stopKeepWorking(): void {
  useKeepWorkingStore.setState({ session: null });
}

const activeSession = (endsAt: number): KeepWorkingSession | null => {
  const session = useKeepWorkingStore.getState().session;
  return session !== null && session.endsAt === endsAt && Date.now() < endsAt ? session : null;
};

async function nudgeThread(
  registry: AtomRegistry.AtomRegistry,
  endsAt: number,
  key: string,
): Promise<void> {
  const progress = activeSession(endsAt)?.threads[key];
  if (progress === undefined || !key.includes("\u0000")) return;
  const ref = parseThreadKey(key);
  if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) return;
  const thread = registry.get(environmentThreadShells.threadShellAtom(ref));
  if (thread === null || thread.archivedAt !== null) return;
  const state = {
    status: thread.runtime?.status ?? null,
    latestRunId: thread.latestRun?.runId ?? null,
    needsUser:
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      (thread.pendingSubagentRequest ?? null) !== null ||
      (thread.pendingGuestMessageCount ?? 0) > 0 ||
      thread.hasActionableProposedPlan ||
      registry.get(environmentThreadShells.childThreadInputsAtom(ref)).length > 0,
    hasBackgroundWork: thread.pendingBackgroundTasks.length > 0,
    stopRequested:
      registry
        .get(environmentThreadShells.environmentThreadIndexAtom(ref.environmentId))
        .get(ref.threadId)?.latestRunStopRequested === true,
    nudges: progress.nudges,
    judgedRunId: progress.judgedRunId,
    probed: progress.probed,
  };
  const runId = state.latestRunId;
  const skip = keepWorkingSkipReason(state);
  if (runId === null || skip !== null) {
    if (skip !== null)
      useKeepWorkingStore.setState(({ session }) =>
        session === null || session.endsAt !== endsAt
          ? { session }
          : { session: noteKeepWorkingSkip(session, key, skip) },
      );
    return;
  }

  // Shell rows carry no message text, so the run's last message comes from the thread itself.
  const projection = await runAtomCommand(
    registry,
    threadProjectionRead,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId } },
    { reportFailure: false },
  );
  if (projection._tag !== "Success") return;
  if (projection.value.runtimeRequests.some((request) => request.status === "pending")) return;
  const decision = await decideNudge({
    thread: state,
    lastAssistantText: lastAssistantText(projection.value.messages, runId),
  });
  if (activeSession(endsAt) === null) return;
  if (decision.nudge) {
    const selection = lastWorkingSelection(projection.value.runs);
    const sent = await runAtomCommand(
      registry,
      threadEnvironment.startTurn,
      {
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text:
              decision.reason !== "probe"
                ? KEEP_WORKING_MESSAGE
                : activeSession(endsAt)?.nextTask === true
                  ? KEEP_WORKING_NEXT_MESSAGE
                  : KEEP_WORKING_PROBE_MESSAGE,
            attachments: [],
          },
          ...(selection === null ? {} : { modelSelection: selection }),
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: "queue",
        },
      },
      { reportFailure: false },
    );
    if (sent._tag !== "Success") return;
  }
  useKeepWorkingStore.setState(({ session }) =>
    session === null || session.endsAt !== endsAt
      ? { session }
      : { session: recordKeepWorkingRun(session, key, runId, decision) },
  );
}

async function tick(registry: AtomRegistry.AtomRegistry): Promise<void> {
  // Another tab may have nudged or stopped since this one last read the session.
  await useKeepWorkingStore.persist.rehydrate();
  const session = useKeepWorkingStore.getState().session;
  if (session === null) return;
  for (const key of Object.keys(session.threads)) {
    if (activeSession(session.endsAt) === null) return;
    await nudgeThread(registry, session.endsAt, key);
  }
}

/**
 * Runs the keep-working session for the life of the page: while one is active, checks its threads
 * on an interval and nudges the ones that stopped with work left, then ends it at its end time.
 */
export function startKeepWorking(registry: AtomRegistry.AtomRegistry): void {
  let armedEndsAt: number | null = null;
  let interval: ReturnType<typeof setInterval> | undefined;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  let ticking = false;
  const runTick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      // Tabs share the session through storage; the lock keeps two of them from nudging one run.
      if (typeof navigator !== "undefined" && navigator.locks !== undefined) {
        await navigator.locks.request("t3code:keep-working", { ifAvailable: true }, (lock) =>
          lock === null ? undefined : tick(registry),
        );
      } else {
        await tick(registry);
      }
    } finally {
      ticking = false;
    }
  };
  const arm = () => {
    const endsAt = useKeepWorkingStore.getState().session?.endsAt ?? null;
    if (endsAt === armedEndsAt) return;
    armedEndsAt = endsAt;
    clearInterval(interval);
    clearTimeout(endTimer);
    if (endsAt === null) return;
    const remaining = endsAt - Date.now();
    if (remaining <= 0) {
      stopKeepWorking();
      return;
    }
    interval = setInterval(() => void runTick(), KEEP_WORKING_INTERVAL_MS);
    endTimer = setTimeout(stopKeepWorking, remaining);
    void runTick();
  };
  useKeepWorkingStore.subscribe(arm);
  window.addEventListener("storage", (event) => {
    if (event.key === KEEP_WORKING_STORAGE_KEY || event.key === null) {
      void useKeepWorkingStore.persist.rehydrate();
    }
  });
  arm();
}
