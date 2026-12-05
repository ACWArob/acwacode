/** What a thread's shell means to the extension. */
import {
  applyShellStreamEvent,
  mergeShellSnapshotProjects,
} from "@t3tools/client-runtime/state/shell";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/**
 * `subscribeShell`'s items folded into one snapshot. A later "snapshot" may carry only project
 * details, with no threads, so it is merged rather than taken as the whole truth.
 */
export function applyShellItem(
  latest: OrchestrationV2ShellSnapshot | null,
  item: OrchestrationV2ShellStreamItem,
): OrchestrationV2ShellSnapshot | null {
  if (item.kind === "snapshot") {
    const { resolvedRepositoryIdentityRoots } = item;
    return mergeShellSnapshotProjects(
      latest,
      item.snapshot,
      resolvedRepositoryIdentityRoots && { resolvedRepositoryIdentityRoots },
    );
  }
  if (latest === null || item.kind === "synchronized" || item.kind === "snapshot-required") {
    return latest;
  }
  return applyShellStreamEvent(latest, item);
}

const FINISHED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

export const threadStatus = (thread: OrchestrationV2ThreadShell) =>
  thread.activityRunStatus ?? thread.status;

/** The run is over and nothing waits on the user inside kotrai. */
export const isFinished = (thread: OrchestrationV2ThreadShell) =>
  FINISHED.has(threadStatus(thread)) && thread.pendingRuntimeRequest === null;

/** An agent is at work right now, so there is something to stop. */
export const isRunning = (thread: OrchestrationV2ThreadShell) => {
  const status = threadStatus(thread);
  return status !== "idle" && !FINISHED.has(status);
};

/** What the panel's status chip says. */
export function statusLabel(thread: OrchestrationV2ThreadShell, waitingInChrome: boolean) {
  const request = thread.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") {
    return request.kind === "user_input" ? "Needs input" : "Needs approval";
  }
  const status = threadStatus(thread);
  if (status === "failed") return thread.lastErrorClass === "usage_limit" ? "Limited" : "Failed";
  if (waitingInChrome && FINISHED.has(status)) return "Waiting for you in Chrome";
  if (status === "completed") return "Done";
  if (status === "interrupted" || status === "cancelled") return "Stopped";
  if (status === "idle" || status === "rolled_back") return "Idle";
  return status === "queued" || status === "preparing" ? "Starting" : "Working";
}

/**
 * kotrai's push rule (`notifications/pushAlert.ts`): only a thread that needs an answer or
 * failed is worth interrupting for.
 */
export function alertFor(thread: OrchestrationV2ThreadShell, nowMillis: number) {
  if (thread.archivedAt !== null) return null;
  if (thread.snoozedUntil && DateTime.toEpochMillis(thread.snoozedUntil) > nowMillis) return null;
  const request = thread.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") {
    return {
      key: `request:${request.id}`,
      title: request.kind === "user_input" ? "Input needed" : "Approval needed",
    };
  }
  if (
    threadStatus(thread) !== "failed" ||
    thread.lastErrorClass === "usage_limit" ||
    thread.settledOverride === "settled"
  ) {
    return null;
  }
  return { key: `failed:${thread.latestRunId}`, title: "Task failed" };
}

/** The extension's threads and whatever their agents delegated to. */
export function browserThreads(
  snapshot: OrchestrationV2ShellSnapshot,
  roots: ReadonlySet<ThreadId>,
): Array<OrchestrationV2ThreadShell> {
  const parents = new Map(
    snapshot.threads.map((thread) => [thread.id, thread.lineage.parentThreadId]),
  );
  return snapshot.threads.filter((thread) => {
    let current: ThreadId | null | undefined = thread.id;
    for (let depth = 0; current && depth < 10; depth += 1) {
      if (roots.has(current)) return true;
      current = parents.get(current);
    }
    return false;
  });
}
