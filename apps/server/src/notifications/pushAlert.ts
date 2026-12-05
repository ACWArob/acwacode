import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import * as DateTime from "effect/DateTime";

/**
 * Whether this thread is worth waking a device for: it needs an answer, or it failed. A usage
 * limit is not a failure to act on, and finished work waits in Updates.
 */
export function pushAlertFor(thread: AgentAwarenessThread, nowMillis: number) {
  if (thread.archivedAt !== null || isSnoozed(thread, nowMillis)) return null;
  const request = thread.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") {
    return {
      key: `request:${request.id}`,
      title: request.kind === "user_input" ? "Input needed" : "Approval needed",
      at: DateTime.toEpochMillis(request.createdAt),
    };
  }
  if (
    (thread.activityRunStatus ?? thread.status) !== "failed" ||
    thread.lastErrorClass === "usage_limit" ||
    thread.settledOverride === "settled"
  ) {
    return null;
  }
  return {
    key: `failed:${thread.latestRunId}`,
    title: "Thread failed",
    at: DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt),
  };
}
