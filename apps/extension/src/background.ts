/**
 * The service worker: holds the paired connection, runs agents' browser calls, closes finished
 * tasks' tabs and pings the user.
 */
import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import type { SharedPage } from "@t3tools/shared/sharedPage";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { makeChromeBrowser } from "./chrome.ts";
import { loadChats, onChatsChange } from "./chats.ts";
import { emptyHostState, type Host, type HostState, makeHost } from "./host.ts";
import { PANEL_PORT, type PanelMessage, readSession, SESSION, showTab } from "./messages.ts";
import { pagePrefill } from "./prefill.ts";
import { keepConnected, loadPairing, onPairingChange, type ServerClient } from "./server.ts";
import { alertFor, applyShellItem, browserThreads, isFinished } from "./threads.ts";

const KEEP_ALIVE = "kotrai-keep-alive";
const MENU = { selection: "kotrai-selection", page: "kotrai-page", stopAll: "kotrai-stop-all" };
const MAX_NOTIFIED = 200;

let host: Host;
let client: ServerClient | null = null;
let snapshot: OrchestrationV2ShellSnapshot | null = null;
let environmentId = "";
let serverUrl = "";
let roots = new Set<ThreadId>();
let chats: ReadonlyArray<ThreadId> = [];
/** Shell threads already checked against the server's task list. */
let checked = new Set<ThreadId>();
let notified: Set<string> | null = null;
let shellWork: Promise<unknown> = Promise.resolve();

const notify = (id: string, title: string, message: string) =>
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icon.png",
    title,
    message: message.slice(0, 300),
    requireInteraction: true,
  });

const saveHost = (state: HostState) => {
  void chrome.storage.session.set({ [SESSION.host]: state });
  const open = Object.keys(state.tasks).length;
  void chrome.action.setBadgeText({ text: open > 0 ? String(open) : "" });
};

/** The open panels' ports. Chrome does not say which window a side panel is in; its port does. */
const panels = new Map<chrome.runtime.Port, number>();
const browser = makeChromeBrowser(async (windowId) => [...panels.values()].includes(windowId));

const readChats = async () => {
  chats = await loadChats();
};
onChatsChange(() => void readChats());

/** Every thread the extension set going: its tasks, lanes and chats. */
const ownThreads = (...more: ReadonlyArray<ThreadId>) => new Set([...roots, ...chats, ...more]);

const ready = (async () => {
  await readChats();
  const state = { ...emptyHostState(), ...(await readSession<HostState>(SESSION.host)) };
  const seen = await readSession<Array<string>>(SESSION.notified);
  notified = seen ? new Set(seen) : null;
  host = makeHost({
    browser,
    state,
    save: saveHost,
    needsUser: (_threadId, title, message, tabId) =>
      notify(`tab:${tabId}`, `Needs you: ${title}`, message),
  });
})();

/** A woken worker has to reconnect before the server can be told anything. */
const untilConnected = async () => {
  const deadline = Date.now() + 5_000;
  while ((client === null || snapshot === null) && Date.now() < deadline) {
    await browser.sleep(100);
  }
};

/** False when the server could not be told, so agents may still be running. */
const stopThreads = async (threadIds: ReadonlyArray<ThreadId>) => {
  await ready;
  // Close the tabs first: that holds even while the server is out of reach.
  const closeTabs = async (ids: ReadonlyArray<ThreadId>) => {
    for (const threadId of ids) {
      const thread = snapshot?.threads.find((each) => each.id === threadId);
      await host.stop(threadId, thread?.latestRunId ?? null);
    }
  };
  await closeTabs(threadIds);
  await untilConnected();
  if (client === null) return false;
  let told = true;
  for (const threadId of threadIds) {
    // A finished task can still have delegates at work, so they stop with it.
    if (snapshot) {
      await closeTabs(browserThreads(snapshot, new Set([threadId])).map((thread) => thread.id));
    }
    const exit = await Effect.runPromiseExit(
      client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "thread.stop",
        commandId: CommandId.make(crypto.randomUUID()),
        threadId,
        stopDelegatedTasks: true,
      }),
    );
    told &&= Exit.isSuccess(exit);
  }
  return told;
};

const stopAll = async () => {
  await chrome.storage.session.set({ [SESSION.stoppedAll]: Date.now() });
  await ready;
  await host.unshare();
  await untilConnected();
  const running = snapshot
    ? browserThreads(snapshot, ownThreads())
        .filter((thread) => !isFinished(thread))
        .map((thread) => thread.id)
    : [];
  const open = Object.keys(host.tasks()) as Array<ThreadId>;
  return stopThreads([...new Set([...running, ...open])]);
};

const refreshRoots = async (current: ServerClient, shell: OrchestrationV2ShellSnapshot) => {
  if (shell.threads.every((thread) => checked.has(thread.id))) return;
  const state = await Effect.runPromise(current[WS_METHODS.agentBrowserGetState]({}));
  roots = new Set(state.tasks.map((task) => task.threadId));
  checked = new Set(shell.threads.map((thread) => thread.id));
};

const pingAboutThreads = (shell: OrchestrationV2ShellSnapshot) => {
  const open = Object.keys(host.tasks()) as Array<ThreadId>;
  // The first look ever only takes note of what was already waiting.
  const quiet = notified === null;
  const seen = (notified ??= new Set<string>());
  for (const thread of browserThreads(shell, ownThreads(...open))) {
    const alert = alertFor(thread, Date.now());
    if (alert === null || seen.has(alert.key)) continue;
    seen.add(alert.key);
    if (!quiet) {
      notify(`thread:${thread.id}:${alert.key}`, alert.title, thread.title);
    }
  }
  notified = new Set([...seen].slice(-MAX_NOTIFIED));
  void chrome.storage.session.set({ [SESSION.notified]: [...notified] });
};

const onShell = (current: ServerClient, shell: OrchestrationV2ShellSnapshot) => {
  shellWork = shellWork
    .then(async () => {
      await refreshRoots(current, shell);
      await host.onThreads(shell.threads);
      pingAboutThreads(shell);
    })
    .catch((error: unknown) => console.warn("kotrai: could not apply thread updates", error));
};

const clientId = async () => {
  const stored = (await chrome.storage.local.get("clientId")).clientId as string | undefined;
  if (stored) return stored;
  const created = crypto.randomUUID();
  await chrome.storage.local.set({ clientId: created });
  return created;
};

const session = Effect.fn(function* (current: ServerClient) {
  const id = yield* Effect.promise(clientId);
  const config = yield* current[WS_METHODS.serverGetConfig]({});
  environmentId = config.environment.environmentId;
  client = current;
  checked = new Set();
  yield* Effect.addFinalizer(() => Effect.sync(() => (client = null)));

  const calls = current[WS_METHODS.agentBrowserConnect]({ clientId: id }).pipe(
    Stream.runForEach((event) => {
      if (event.type !== "request") return Effect.void;
      const { requestId } = event.request;
      return Effect.promise(() => host.handle(event.request)).pipe(
        Effect.flatMap((answer) =>
          current[WS_METHODS.agentBrowserRespond]({
            connectionId: event.connectionId,
            requestId,
            ...answer,
          }),
        ),
        Effect.ignore({ log: true }),
        Effect.forkScoped,
      );
    }),
  );
  const shells = current[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({}).pipe(
    Stream.runForEach((item) =>
      Effect.sync(() => {
        const next = applyShellItem(snapshot, item);
        if (next === null || next === snapshot) return;
        snapshot = next;
        onShell(current, next);
      }),
    ),
  );
  // Either stream ending means the connection is gone.
  yield* Effect.raceFirst(calls, shells);
});

let connection: Fiber.Fiber<unknown> | null = null;

const connect = async () => {
  await ready;
  if (connection) await Effect.runPromise(Fiber.interrupt(connection));
  connection = null;
  snapshot = null;
  const pairing = await loadPairing();
  if (pairing === null) return;
  serverUrl = pairing.httpBaseUrl;
  connection = Effect.runFork(keepConnected(pairing, session, () => undefined));
};

let connecting = connect();
const reconnect = () => {
  connecting = connecting.then(connect, connect);
};
onPairingChange(reconnect);

// A suspended worker wakes on this and reconnects by running the file again.
void chrome.alarms.create(KEEP_ALIVE, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => undefined);
chrome.runtime.onStartup.addListener(() => undefined);

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU.selection,
      title: "Send selection to kotrai agent",
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: MENU.page,
      title: "Send page to kotrai agent",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: MENU.stopAll,
      title: "Stop all kotrai agents",
      contexts: ["action"],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU.stopAll) {
    return void stopAll().then((told) => {
      if (!told)
        notify("stop", "Tabs closed", "kotrai is out of reach; agents may still be running.");
    });
  }
  // Opening the panel needs the click, so it goes before any await.
  if (tab?.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId });
  void chrome.storage.session.set({
    [SESSION.prefill]: pagePrefill(info.pageUrl ?? "", info.selectionText),
  });
});

const fromPanel = async (message: PanelMessage) => {
  if (message.type === "stopAll") return stopAll();
  if (message.type === "stop") return stopThreads(message.threadIds);
  await ready;
  if (message.type === "share") return host.share(message.tabId, message.windowId);
  if (message.type === "sendShared")
    return host.sendShared(
      message.threadId,
      message.windowId,
      message.tabId,
      message.url,
      message.page,
    );
  if (message.type === "captureTab") {
    const tab = await browser.getTab(message.tabId);
    if (!tab || tab.url !== message.url || !(await browser.panelOpen(message.windowId)))
      return null;
    if (message.selection && (!tab.active || tab.windowId !== message.windowId)) return null;
    const page = (await browser.page(message.tabId, { type: "share" })) as SharedPage;
    if ((await browser.getTab(message.tabId))?.url !== tab.url) return null;
    return message.selection ? page.selection : page.text;
  }
  if (message.type === "drafting") return host.setDrafting(message.threadId, message.on);
  await host.unshare(message.windowId);
  return true;
};

chrome.runtime.onMessage.addListener((message: PanelMessage, sender, respond) => {
  // Only the panel: the content script shares the extension's id and runs beside web pages.
  if (!sender.url?.startsWith(chrome.runtime.getURL("sidepanel.html"))) return false;
  void fromPanel(message).then(respond, (error: unknown) => {
    console.warn("kotrai: the panel's request failed", error);
    respond(message.type === "share" ? "Chrome could not share that tab." : null);
  });
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith(PANEL_PORT)) return;
  const windowId = Number(port.name.slice(PANEL_PORT.length));
  panels.set(port, windowId);
  port.onDisconnect.addListener(() => {
    panels.delete(port);
    void ready.then(async () => {
      if (!(await browser.panelOpen(windowId))) await host.onPanelClosed(windowId);
    });
  });
});

chrome.notifications.onClicked.addListener((id) => {
  void chrome.notifications.clear(id);
  const [kind, target] = id.split(":");
  if (kind === "tab") {
    void showTab(Number(target)).catch(() => undefined);
  } else if (serverUrl) {
    void chrome.tabs.create({ url: new URL(`/${environmentId}/${target}`, serverUrl).href });
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  void ready.then(() => host.onTabCreated(tab.id!, tab.openerTabId));
});
chrome.tabs.onDetached.addListener((tabId, info) => {
  void ready.then(() => host.onTabDetached(tabId, info.oldWindowId));
});
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  void ready.then(() => host.onTabActivated(tabId, windowId));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void ready.then(() => host.onTabRemoved(tabId));
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === "loading") void ready.then(() => host.onTabLoading(tabId));
  else if (change.status === "complete") void ready.then(() => host.onTabLoaded(tabId));
});
