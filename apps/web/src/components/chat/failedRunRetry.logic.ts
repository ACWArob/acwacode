import type { ModelSelection, OrchestrationV2Run } from "@t3tools/contracts";

import { lastWorkingSelection } from "./composerNoteMode";

type RetryRun = Pick<
  OrchestrationV2Run,
  "id" | "ordinal" | "modelSelection" | "status" | "userMessageId"
>;

export interface FailedRunRetry {
  readonly runId: RetryRun["id"];
  readonly userMessageId: RetryRun["userMessageId"];
  readonly selection: ModelSelection;
}

/**
 * When the thread's latest run failed, the agent to resend its message to: the last agent that
 * worked in this thread, else the general route. Null when that is the agent that just failed.
 */
export function resolveFailedRunRetry(
  runs: ReadonlyArray<RetryRun>,
  general: ModelSelection | null,
): FailedRunRetry | null {
  const latest = runs.reduce<RetryRun | null>(
    (best, run) => (best === null || run.ordinal > best.ordinal ? run : best),
    null,
  );
  if (latest?.status !== "failed") return null;
  const selection = lastWorkingSelection(runs) ?? general;
  if (
    selection === null ||
    (selection.instanceId === latest.modelSelection.instanceId &&
      selection.model === latest.modelSelection.model)
  )
    return null;
  return { runId: latest.id, userMessageId: latest.userMessageId, selection };
}
