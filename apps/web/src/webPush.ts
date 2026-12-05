import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import type { AtomRegistry } from "effect/reactivity";

import { retainBackgroundScope } from "./lib/backgroundActivityReporter";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentSummaries } from "./state/presentation";
import { serverEnvironment } from "./state/server";
import { environmentShell } from "./state/shell";

// Each environment has its own signing key, and a registration holds one, so each gets a scope.
const SCOPE_PATH = "/push-scope/";

export const isPushSupported = () =>
  !window.desktopBridge &&
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  typeof Notification !== "undefined";

async function pushRegistrations() {
  const registrations = await navigator.serviceWorker.getRegistrations();
  return registrations.flatMap((registration) => {
    const id = new URL(registration.scope).pathname.split(SCOPE_PATH)[1]?.replace(/\/$/, "");
    return id ? [{ registration, environmentId: EnvironmentId.make(decodeURIComponent(id)) }] : [];
  });
}

function activated(registration: ServiceWorkerRegistration) {
  const worker = registration.active ?? registration.installing ?? registration.waiting;
  if (!worker || worker.state === "activated") return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve();
      else if (worker.state === "redundant") reject(new Error("Notification worker failed"));
    });
  });
}

async function subscribeEnvironment(environmentId: EnvironmentId) {
  const key = await runAtomCommand(appAtomRegistry, serverEnvironment.getPushKey, {
    environmentId,
    input: {},
  });
  if (key._tag === "Failure") throw new Error("This environment has no push key");
  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: `${SCOPE_PATH}${encodeURIComponent(environmentId)}/`,
  });
  await activated(registration);
  const options = { userVisibleOnly: true, applicationServerKey: key.value.publicKey };
  const subscription = await registration.pushManager.subscribe(options).catch(async () => {
    // A subscription made with an older server key has to go first.
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    return registration.pushManager.subscribe(options);
  });
  const { keys } = subscription.toJSON();
  const sent = await runAtomCommand(appAtomRegistry, serverEnvironment.subscribePush, {
    environmentId,
    input: { endpoint: subscription.endpoint, p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" },
  });
  if (sent._tag === "Failure") throw new Error("The environment refused the subscription");
}

export async function isPushEnabled() {
  return (await subscribedEnvironments()).size > 0;
}

/** Call from a click: iOS only asks for permission during one. Succeeds if any environment does. */
export async function enablePush(environmentIds: readonly EnvironmentId[]) {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Notifications are not allowed");
  }
  const results = await Promise.allSettled(environmentIds.map(subscribeEnvironment));
  if (!results.some((result) => result.status === "fulfilled")) {
    throw new Error("No environment accepted the subscription");
  }
}

async function removeRegistration(registration: ServiceWorkerRegistration) {
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  await registration.unregister();
}

export async function disablePush() {
  for (const { registration, environmentId } of await pushRegistrations()) {
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      // An unreachable environment drops it when the push service reports it gone.
      await runAtomCommand(appAtomRegistry, serverEnvironment.unsubscribePush, {
        environmentId,
        input: { endpoint: subscription.endpoint },
      });
    }
    await removeRegistration(registration);
  }
}

async function subscribedEnvironments() {
  const found = await Promise.all(
    (await pushRegistrations()).map(async (item) =>
      (await item.registration.pushManager.getSubscription()) ? [item.environmentId] : [],
    ),
  );
  return new Set(found.flat());
}

/**
 * Tells servers which thread is on screen, so they don't push about it; opens the thread behind
 * a tapped push; and renews this device's subscriptions, which are tied to the current sign-in.
 */
export function startWebPush(registry: AtomRegistry.AtomRegistry, router: AnyRouter) {
  let releaseViewed = () => {};
  let viewed = "";
  const reportViewedThread = () => {
    const { environmentId, threadId } = (router.state.matches.at(-1)?.params ?? {}) as {
      environmentId?: string;
      threadId?: string;
    };
    const next = environmentId && threadId ? `${environmentId}/${threadId}` : "";
    if (next === viewed) return;
    viewed = next;
    releaseViewed();
    releaseViewed = next
      ? retainBackgroundScope(EnvironmentId.make(environmentId!), {
          type: "thread",
          threadId: ThreadId.make(threadId!),
        })
      : () => {};
  };
  router.subscribe("onResolved", reportViewedThread);
  reportViewedThread();

  if (!isPushSupported()) return;
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type !== "kotrai.openThread") return;
    const [, environmentId, threadId] = String(event.data.path).split("/");
    if (!environmentId || !threadId) return;
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
    });
  });
  navigator.serviceWorker.startMessages();

  const renewed = new Set<EnvironmentId>();
  const renew = async (environmentId: EnvironmentId) => {
    // Push may have been switched off since the app opened.
    if (Notification.permission !== "granted") return;
    if ((await subscribedEnvironments()).has(environmentId)) {
      await subscribeEnvironment(environmentId);
    }
  };
  const renewWhenLive = async () => {
    for (const environmentId of await subscribedEnvironments()) {
      const atom = environmentShell.stateValueAtom(environmentId);
      const onShell = () => {
        const shell = registry.get(atom);
        if (renewed.has(environmentId) || shell.status !== "live" || Option.isNone(shell.snapshot))
          return;
        renewed.add(environmentId);
        // A failure is retried the next time the app opens.
        void renew(environmentId).catch(() => undefined);
      };
      registry.subscribe(atom, onShell);
      onShell();
    }
  };
  // A removed environment must stop reaching this device. Its server forgets the subscription
  // when the push service reports it gone.
  const forget = async (removed: ReadonlySet<EnvironmentId>) => {
    for (const { registration, environmentId } of await pushRegistrations()) {
      if (removed.has(environmentId)) await removeRegistration(registration);
    }
  };

  let known = new Set<EnvironmentId>();
  let started = false;
  const onEnvironments = () => {
    const current = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    const removed = new Set([...known].filter((id) => !current.has(id)));
    known = current;
    if (removed.size > 0) void forget(removed).catch(() => undefined);
    if (started || current.size === 0) return;
    started = true;
    void renewWhenLive().catch(() => undefined);
  };
  registry.subscribe(environmentSummaries.environmentIdsAtom, onEnvironments);
  onEnvironments();
}
