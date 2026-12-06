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
import { pushAlertFor, telegramAlertFor } from "./pushAlert.ts";
import * as Telegram from "./Telegram.ts";
import * as WebPush from "./WebPush.ts";

/** Pushes to subscribed devices when a thread starts needing the user, or fails. */
export const start = Effect.fn("ThreadPush.start")(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const background = yield* BackgroundPolicy.BackgroundPolicy;
  const push = yield* WebPush.WebPush;
  const telegram = yield* Telegram.start();
  const startedAt = yield* Clock.currentTimeMillis;
  const telegramAlerted = new Map<ThreadId, string>();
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
    const subscribed = yield* push.hasSubscriptions;
    if (!subscribed && telegram === null) return;
    const thread = yield* read(threadId);
    if (thread === null) return;
    if (telegram !== null) {
      yield* telegram
        .answer(thread)
        .pipe(Effect.catchCause(() => Effect.logWarning("Telegram answer could not be delivered")));
    }
    const now = yield* Clock.currentTimeMillis;
    const alert = pushAlertFor(thread, now);
    const preferences = telegram === null ? null : yield* telegram.preferences;
    const telegramAlert =
      preferences === null
        ? null
        : telegramAlertFor(thread, now, preferences.telegramNotifyWhenDone);
    const webDue =
      subscribed && alert !== null && alert.at >= startedAt && alerted.get(threadId) !== alert.key;
    const telegramDue =
      telegramAlert !== null &&
      telegramAlert.at >= startedAt &&
      !(
        telegramAlert.key.startsWith("completed:") &&
        telegram?.answered(threadId, thread.latestRunId)
      ) &&
      telegramAlerted.get(threadId) !== telegramAlert.key;
    if (!webDue && !telegramDue) return;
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
    const environmentId = yield* environment.getEnvironmentId;
    const path = `/${environmentId}/${shown.id}`;
    if (telegram !== null && telegramDue) {
      telegramAlerted.set(threadId, telegramAlert.key);
      const request = thread.pendingRuntimeRequest;
      yield* telegram.notify({
        threadId: shown.id,
        title: telegramAlert.title,
        body: shown.title,
        path,
        ...(request !== null &&
        telegramAlert.key === `request:${request.id}` &&
        request.kind !== "user_input" &&
        request.kind !== "auth_refresh"
          ? { approval: { threadId: thread.id, requestId: request.id } }
          : {}),
      });
    }
    if (!webDue) return;
    alerted.set(threadId, alert.key);
    if (yield* beingWatched(shown.id)) return;
    yield* push.send(
      {
        title: alert.title,
        body: shown.title,
        path,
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
