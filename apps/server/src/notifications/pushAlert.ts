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

export function telegramAlertFor(
  thread: AgentAwarenessThread,
  now: number,
  notifyWhenDone: boolean,
) {
  const attention = pushAlertFor(thread, now);
  if (attention?.key.startsWith("request:")) return attention;
  if (thread.archivedAt !== null || isSnoozed(thread, now)) return null;
  if (thread.settledOverride === "active" && thread.unsettledAt) {
    return {
      key: `needs-user:${DateTime.toEpochMillis(thread.unsettledAt)}`,
      title: "Needs Adam",
      at: DateTime.toEpochMillis(thread.unsettledAt),
    };
  }
  if (!notifyWhenDone) return null;
  if (attention !== null) return attention;
  if ((thread.activityRunStatus ?? thread.status) !== "completed" || !thread.latestRunCompletedAt)
    return null;
  return {
    key: `completed:${thread.latestRunId}`,
    title: "Thread finished",
    at: DateTime.toEpochMillis(thread.latestRunCompletedAt),
  };
}
