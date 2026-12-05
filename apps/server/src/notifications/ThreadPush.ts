import { isListedThreadLineage, type ThreadId } from "@t3tools/contracts";
import { subagentAwaitsUser } from "@t3tools/shared/agentAwareness";
import { threadNotificationTag } from "@t3tools/shared/threadNotificationTag";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import {
  makeAgentAwarenessPublishWorker,
  shouldPublishAgentAwarenessEvent,
} from "../relay/AgentAwarenessRelay.ts";
import { forkParked } from "../serverActivation.ts";
import { pushAlertFor } from "./pushAlert.ts";
import * as WebPush from "./WebPush.ts";

/** Pushes to subscribed devices when a thread starts needing the user, or fails. */
export const start = Effect.fn("ThreadPush.start")(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const background = yield* BackgroundPolicy.BackgroundPolicy;
  const push = yield* WebPush.WebPush;
  const startedAt = yield* Clock.currentTimeMillis;
  const alerted = new Map<ThreadId, string>();

  const read = (threadId: ThreadId) =>
    threads
      .getAgentAwarenessSnapshot(threadId)
      .pipe(Effect.map((snapshot) => snapshot.threads[0] ?? null));

  const beingWatched = (threadId: ThreadId) =>
    background.snapshot.pipe(
      Effect.map((snapshot) =>
        snapshot.leases.some(
          (lease) =>
            lease.focused &&
            lease.visible &&
            DateTime.isGreaterThan(lease.expiresAt, snapshot.updatedAt) &&
            lease.scopes.some((scope) => scope.type === "thread" && scope.threadId === threadId),
        ),
      ),
    );

  const publish = Effect.fnUntraced(function* (threadId: ThreadId) {
    if (!(yield* push.hasSubscriptions)) return;
    const thread = yield* read(threadId);
    if (thread === null) return;
    const alert = pushAlertFor(thread, yield* Clock.currentTimeMillis);
    // Old news stays quiet: an unrelated update must not re-announce it after a restart.
    if (alert === null || alert.at < startedAt || alerted.get(threadId) === alert.key) return;
    // A subagent's request that only the user can answer is announced on its top-level thread.
    let shown = thread;
    if (!isListedThreadLineage(thread.lineage)) {
      if (!subagentAwaitsUser(thread)) return;
      const seen = new Set([thread.id]);
      while (!isListedThreadLineage(shown.lineage)) {
        const parentId = shown.lineage.parentThreadId;
        if (parentId === null || seen.has(parentId)) return;
        seen.add(parentId);
        const parent = yield* read(parentId);
        if (parent === null) return;
        shown = parent;
      }
    }
    alerted.set(threadId, alert.key);
    if (yield* beingWatched(shown.id)) return;
    const environmentId = yield* environment.getEnvironmentId;
    yield* push.send(
      {
        title: alert.title,
        body: shown.title,
        path: `/${environmentId}/${shown.id}`,
        tag: threadNotificationTag(environmentId, shown.id),
      },
      alert.at,
    );
  });

  const worker = yield* makeAgentAwarenessPublishWorker((threadId) =>
    publish(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("thread push failed", { threadId, cause: Cause.pretty(cause) }),
      ),
    ),
  );
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) =>
      shouldPublishAgentAwarenessEvent(event) ? worker.enqueue(event.threadId) : Effect.void,
    ),
  );
});
