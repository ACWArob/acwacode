// Shows pushes from a kotrai server and opens the thread behind them.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
  const message = event.data?.json();
  if (!message) return;
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      // A later wait on the same thread replaces the banner and must still alert.
      renotify: true,
      icon: "/icon-192x192.png",
      data: { path: message.path },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = event.notification.data?.path ?? "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(([open]) => {
      if (!open) return self.clients.openWindow(path);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A window Client takes no origin.
      open.postMessage({ type: "kotrai.openThread", path });
      return open.focus();
    }),
  );
});
