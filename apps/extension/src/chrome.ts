/** The host's `Browser` on the real extension APIs. */
import type { AgentBrowserOwner } from "@t3tools/contracts";
import {
  BLOCKED_PAGE,
  DOWNLOAD_RULE_IDS,
  downloadRules,
  FIRST_LANE_RULE_ID,
  laneRules,
} from "./rules.ts";
import { guardPage } from "./guardPage.ts";
import type { Browser } from "./host.ts";
import type { PageAction } from "./page/protocol.ts";

const LOAD_TIMEOUT_MS = 30_000;
const SCREENSHOT_TIMEOUT_MS = 10_000;
const SCREENSHOT_MAX_WIDTH = 1_280;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const within = <T>(work: Promise<T>, ms: number) =>
  Promise.race([
    work,
    sleep(ms).then(() => {
      throw new Error("Chrome did not draw the tab; use browser_read.");
    }),
  ]);

/**
 * The one use of the debugger, for a tab Chrome will not capture as it is: attach, take the one
 * picture, detach. It sends no other command.
 */
const captureThroughDebugger = async (tabId: number) => {
  await chrome.debugger.attach({ tabId }, "1.3");
  try {
    const shot = (await within(
      chrome.debugger.sendCommand({ tabId }, "Page.captureScreenshot", { format: "png" }),
      SCREENSHOT_TIMEOUT_MS,
    )) as { data: string };
    return `data:image/png;base64,${shot.data}`;
  } finally {
    await chrome.debugger.detach({ tabId }).catch(() => undefined);
  }
};

/** Retina captures are far larger than an agent needs. */
const shrink = async (dataUrl: string) => {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const scale = Math.min(1, SCREENSHOT_MAX_WIDTH / bitmap.width);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  const bytes = new Uint8Array(
    await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer(),
  );
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { data: btoa(binary), width, height };
};

export function makeChromeBrowser(panelOpen: Browser["panelOpen"]): Browser {
  let ruleWork: Promise<unknown> = Promise.resolve();
  let captureWork: Promise<unknown> = Promise.resolve();

  /** The rules live in Chrome, so they outlast a restarted worker. */
  const setRules = (tabId: number, denied: ReadonlyArray<AgentBrowserOwner> | null) => {
    const next = ruleWork.then(async () => {
      const rules = await chrome.declarativeNetRequest.getSessionRules();
      const guarded = new Set(
        rules
          .filter((rule) => DOWNLOAD_RULE_IDS.includes(rule.id))
          .flatMap((rule) => rule.condition.tabIds ?? []),
      );
      if (denied === null) guarded.delete(tabId);
      else guarded.add(tabId);
      const stale = rules.filter(
        (rule) => rule.id >= FIRST_LANE_RULE_ID && rule.condition.tabIds?.includes(tabId),
      );
      const firstFree = Math.max(FIRST_LANE_RULE_ID, ...rules.map((rule) => rule.id + 1));
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [...DOWNLOAD_RULE_IDS, ...stale.map((rule) => rule.id)],
        addRules: [
          ...(guarded.size > 0 ? downloadRules([...guarded]) : []),
          ...laneRules(tabId, denied ?? [], firstFree),
        ],
      });
    });
    ruleWork = next.catch(() => undefined);
    return next;
  };

  const setPageGuard = (tabId: number, on: boolean) =>
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        world: "MAIN",
        injectImmediately: true,
        func: guardPage,
        args: [on],
      })
      // A blank or error page has nothing to guard.
      .catch(() => undefined);

  const inject = async (tabId: number, action: PageAction, allFrames: boolean) => {
    const target = { tabId, allFrames };
    await chrome.scripting.executeScript({ target, files: ["page.js"] });
    const results = await chrome.scripting.executeScript({
      target,
      func: (next: unknown) =>
        (globalThis as unknown as { kotraiPage: (a: unknown) => unknown }).kotraiPage(next),
      args: [action],
    });
    return results.map((result) => result.result as unknown);
  };

  const settle = async (tabId: number) => {
    // Give a navigation the action started time to show up.
    await sleep(300);
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (!tab || tab.status === "complete") return;
      await sleep(150);
    }
  };

  const capture = async (tabId: number) => {
    // Only the agents window changes which tab it shows; it is never focused.
    const tab = await chrome.tabs.update(tabId, { active: true });
    try {
      const shot = await within(
        chrome.tabs.captureVisibleTab(tab!.windowId, { format: "png" }),
        SCREENSHOT_TIMEOUT_MS,
      );
      const shown = await chrome.tabs.get(tabId);
      if (shown.active && shown.windowId === tab!.windowId) return await shrink(shot);
    } catch {
      // A minimized window often has nothing drawn to capture.
    }
    return shrink(await captureThroughDebugger(tabId));
  };

  return {
    getTab: async (tabId) => {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      return tab
        ? {
            windowId: tab.windowId,
            url: tab.url || tab.pendingUrl || "",
            title: tab.title ?? "",
            active: tab.active,
          }
        : null;
    },
    panelOpen,
    // The user's window: no activating and no debugger, only what is already on screen.
    screenshotShown: async (windowId) =>
      shrink(
        await within(
          chrome.tabs.captureVisibleTab(windowId, { format: "png" }),
          SCREENSHOT_TIMEOUT_MS,
        ),
      ),
    openTab: async (windowId) => {
      if (windowId !== null) {
        const tab = await chrome.tabs
          .create({ windowId, url: "about:blank", active: false })
          .catch(() => undefined);
        if (tab) return { tabId: tab.id!, windowId };
      }
      const window = await chrome.windows.create({
        url: "about:blank",
        focused: false,
        state: "minimized",
      });
      return { tabId: window!.tabs![0]!.id!, windowId: window!.id! };
    },
    navigate: async (tabId, url) => {
      await chrome.tabs.update(tabId, { url });
      await settle(tabId);
    },
    settle,
    protect: async (tabId, denied) => {
      await setRules(tabId, denied);
      await setPageGuard(tabId, true);
    },
    release: async (tabId) => {
      await setRules(tabId, null);
      await setPageGuard(tabId, false);
    },
    isBlockedDownload: async (tabId) => {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      return tab?.url === chrome.runtime.getURL(BLOCKED_PAGE);
    },
    page: async (tabId, action) => (await inject(tabId, action, false))[0],
    pageEveryFrame: (tabId, action) => inject(tabId, action, true),
    screenshot: (tabId) => {
      // One at a time: tasks share the window, and a capture shows its active tab.
      const next = captureWork.then(() => capture(tabId));
      captureWork = next.catch(() => undefined);
      return next;
    },
    closeTabs: async (tabIds) => {
      if (tabIds.length > 0) await chrome.tabs.remove([...tabIds]).catch(() => undefined);
    },
    sleep,
    now: () => Date.now(),
  };
}
