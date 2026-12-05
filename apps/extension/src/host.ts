/**
 * Runs the server's `browser_*` requests. Agents act only in tabs this extension opened, inside
 * one separate "kotrai agents" window; nothing else in the browser is ever read or touched.
 */
import type {
  AgentBrowserInputs,
  AgentBrowserOwner,
  AgentBrowserRequest,
  AgentBrowserResponse,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import { ownerOfUrl } from "@t3tools/shared/browserOwnership";

import type { PageAction, PageOutcome } from "./page/protocol.ts";
import { isFinished, threadStatus } from "./threads.ts";

/** The slice of Chrome the host drives. */
export interface Browser {
  readonly getTab: (
    tabId: number,
  ) => Promise<{ windowId: number; url: string; title: string } | null>;
  /** Opens a tab in the agents window, or in a new unfocused one when that is gone. */
  readonly openTab: (windowId: number | null) => Promise<{ tabId: number; windowId: number }>;
  /** Navigates and waits for the page to load. */
  readonly navigate: (tabId: number, url: string) => Promise<void>;
  /** Waits out a navigation an action may have started. */
  readonly settle: (tabId: number) => Promise<void>;
  /** Blocks downloads, dialogs and other lanes' sites on the tab while an agent drives it. */
  readonly protect: (tabId: number, denied: ReadonlyArray<AgentBrowserOwner>) => Promise<void>;
  /** Lets the user use the tab normally again. */
  readonly release: (tabId: number) => Promise<void>;
  /** Whether the tab now shows the page a blocked download lands on. */
  readonly isBlockedDownload: (tabId: number) => Promise<boolean>;
  readonly page: (tabId: number, action: PageAction) => Promise<unknown>;
  readonly pageEveryFrame: (tabId: number, action: PageAction) => Promise<Array<unknown>>;
  readonly screenshot: (tabId: number) => Promise<{ data: string; width: number; height: number }>;
  /** Chrome closes a window along with its last tab. */
  readonly closeTabs: (tabIds: ReadonlyArray<number>) => Promise<void>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
}

export interface TaskTabs {
  tabIds: Array<number>;
  current: number;
  /** "<agent>: <task>", shown on the tab's banner. */
  title: string;
  runId: string | null;
  /** The shell has shown `runId`, so a finished shell is about this run and not an older one. */
  runSeen: boolean;
  /** A login, code, CAPTCHA or download is waiting on the user. */
  needsUser: boolean;
  clickedAt: number;
  /** Other lanes' sites, kept so a page that loads between calls is guarded too. */
  denied: ReadonlyArray<AgentBrowserOwner>;
}

export interface HostState {
  /** The agents window, once one has been opened. */
  windowId: number | null;
  tasks: Record<string, TaskTabs>;
  /** Runs the user stopped; their late calls are refused. */
  stopped: Record<string, string>;
}

export const emptyHostState = (): HostState => ({ windowId: null, tasks: {}, stopped: {} });

type Answer = Pick<AgentBrowserResponse, "result" | "error">;
type Input<O extends keyof typeof AgentBrowserInputs> = (typeof AgentBrowserInputs)[O]["Type"];

const refusal = (reason: NonNullable<Answer["error"]>["reason"], message: string): Answer => ({
  error: { reason, message },
});

const stoppedAnswer = refusal("blocked", "The user stopped this task. Do not continue it.");
const noTab = refusal("stale_ref", "You have no browser tab; call browser_open first.");
const downloadBlocked = refusal(
  "needs_user",
  "A download was blocked. Downloads need the user: ask them to download it from this tab.",
);

const ADOPT_WINDOW_MS = 3_000;
const TITLE_CHARS = 60;

export function makeHost(options: {
  readonly browser: Browser;
  readonly state: HostState;
  readonly save: (state: HostState) => void;
  readonly needsUser: (threadId: ThreadId, title: string, message: string, tabId: number) => void;
}) {
  const { browser, state } = options;
  const queues = new Map<string, Promise<unknown>>();
  const save = () => options.save(state);

  /** A tab stays the task's only while it is still in the agents window. */
  const isOurs = async (tabId: number) =>
    (await browser.getTab(tabId))?.windowId === state.windowId;

  const currentTab = async (threadId: string) => {
    const task = state.tasks[threadId];
    if (task === undefined) return null;
    for (const tabId of [task.current, ...task.tabIds.toReversed()]) {
      const tab = await browser.getTab(tabId);
      if (tab && tab.windowId === state.windowId) {
        task.current = tabId;
        return { task, tabId, tab };
      }
      if (tab) await browser.release(tabId);
    }
    delete state.tasks[threadId];
    save();
    return null;
  };

  /** Closes the tabs still in the agents window; one the user dragged out is theirs now. */
  const closeTabs = async (tabIds: ReadonlyArray<number>) => {
    const ours: Array<number> = [];
    for (const tabId of tabIds) {
      if (await isOurs(tabId)) ours.push(tabId);
      await browser.release(tabId);
    }
    await browser.closeTabs(ours);
  };

  const close = async (threadId: string) => {
    const task = state.tasks[threadId];
    if (task === undefined) return;
    delete state.tasks[threadId];
    save();
    await closeTabs(task.tabIds);
  };

  // One at a time, so two tasks starting together share one window.
  let opening: Promise<unknown> = Promise.resolve();
  const openTab = () => {
    const next = opening.then(async () => {
      const opened = await browser.openTab(state.windowId);
      state.windowId = opened.windowId;
      return opened.tabId;
    });
    opening = next.catch(() => undefined);
    return next;
  };

  const protect = (tabId: number) => {
    const task = Object.values(state.tasks).find((each) => each.tabIds.includes(tabId));
    return browser.protect(tabId, task?.denied ?? []);
  };

  /** Takes a tab back from its task: the user moved or closed it. */
  const forget = (tabId: number) => {
    for (const [threadId, task] of Object.entries(state.tasks)) {
      task.tabIds = task.tabIds.filter((each) => each !== tabId);
      if (task.tabIds.length === 0) delete state.tasks[threadId];
      else if (task.current === tabId) task.current = task.tabIds.at(-1)!;
    }
    save();
  };

  const showBanner = async (tabId: number) => {
    const task = Object.values(state.tasks).find((each) => each.tabIds.includes(tabId));
    if (!task) return;
    await browser
      .page(tabId, {
        type: "banner",
        state: task.needsUser ? "waiting" : "controlling",
        title: task.title,
      })
      .catch(() => undefined);
  };

  const ownedByOther = (request: AgentBrowserRequest, url: string) => {
    const owner = ownerOfUrl(url, request.denied);
    return owner === null
      ? null
      : refusal("blocked", `${new URL(url).host} is owned by ${owner.lane}, ask Adam.`);
  };

  const pageResult = async (tabId: number, note?: string): Promise<Answer> => {
    const tab = await browser.getTab(tabId);
    if (tab === null) return noTab;
    await protect(tabId);
    await showBanner(tabId);
    return { result: { url: tab.url, title: tab.title, ...(note ? { note } : {}) } };
  };

  /** Puts the tab back on the page it was on; Chrome's Back skips pages no user clicked on. */
  const afterBlockedDownload = async (tabId: number, previous: string) => {
    if (/^https?:\/\//i.test(previous)) await browser.navigate(tabId, previous);
    return downloadBlocked;
  };

  const open = async (request: AgentBrowserRequest): Promise<Answer> => {
    const { url } = request.input as Input<"open">;
    if (!/^https?:\/\//i.test(url)) return refusal("blocked", "Only http and https pages.");
    const refused = ownedByOther(request, url);
    if (refused) return refused;
    let owned = await currentTab(request.threadId);
    if (owned === null) {
      const tabId = await openTab();
      state.tasks[request.threadId] = {
        tabIds: [tabId],
        current: tabId,
        title: `${request.agent}: ${request.title}`.slice(0, TITLE_CHARS),
        runId: request.runId,
        runSeen: false,
        needsUser: false,
        clickedAt: 0,
        denied: request.denied,
      };
      save();
      owned = await currentTab(request.threadId);
      if (owned === null) return refusal("failed", "Chrome did not open a tab.");
    }
    await protect(owned.tabId);
    // Stop may have arrived while the tab was opening.
    if (state.stopped[request.threadId] === request.runId) return stoppedAnswer;
    await browser.navigate(owned.tabId, url);
    if (await browser.isBlockedDownload(owned.tabId)) {
      return afterBlockedDownload(owned.tabId, owned.tab.url);
    }
    const landed = ownedByOther(request, (await browser.getTab(owned.tabId))?.url ?? url);
    if (landed) {
      await browser.navigate(owned.tabId, "about:blank");
      return landed;
    }
    return pageResult(owned.tabId);
  };

  const act = async (request: AgentBrowserRequest): Promise<Answer> => {
    if (request.operation === "open") return open(request);
    if (request.operation === "done") {
      const task = state.tasks[request.threadId];
      if ((request.input as Input<"done">).keepOpen && task) {
        task.needsUser = true;
        return { result: { url: "", title: "", note: "The tab stays open for the user." } };
      }
      await close(request.threadId);
      return { result: { url: "", title: "", note: "Your tabs are closed." } };
    }
    const owned = await currentTab(request.threadId);
    if (owned === null) return noTab;
    const { tabId, task } = owned;
    const previous = owned.tab.url;
    if (!/^https?:\/\//i.test(owned.tab.url)) {
      return refusal("blocked", "This tab is not on a web page; call browser_open.");
    }
    const refused = ownedByOther(request, owned.tab.url);
    if (refused) return refused;
    await protect(tabId);

    const onPage = async (action: PageAction): Promise<Answer> => {
      const outcome = (await browser.page(tabId, action)) as PageOutcome;
      return outcome.ok ? { result: outcome.result } : refusal(outcome.reason, outcome.message);
    };
    const thenSettle = async (action: PageAction) => {
      task.clickedAt = browser.now();
      const answer = await onPage(action);
      if (answer.error) return answer;
      await browser.settle(tabId);
      if (await browser.isBlockedDownload(tabId)) return afterBlockedDownload(tabId, previous);
      const landed = ownedByOther(request, (await browser.getTab(task.current))?.url ?? "");
      if (landed) {
        await browser.navigate(task.current, previous);
        return landed;
      }
      return pageResult(task.current);
    };

    switch (request.operation) {
      case "read":
        return onPage({ type: "read", offset: (request.input as Input<"read">).offset ?? 0 });
      case "click":
        return thenSettle({ type: "click", ref: (request.input as Input<"click">).ref });
      case "type": {
        const { ref, text, submit = false } = request.input as Input<"type">;
        return thenSettle({ type: "type", ref, text, submit });
      }
      case "select": {
        const { ref, value } = request.input as Input<"select">;
        return thenSettle({ type: "select", ref, value });
      }
      case "scroll": {
        const { ref, direction = "down" } = request.input as Input<"scroll">;
        return onPage({ type: "scroll", ref, direction });
      }
      case "upload": {
        if (request.file === undefined) return refusal("failed", "No file was sent.");
        return onPage({
          type: "upload",
          ref: (request.input as Input<"upload">).ref,
          file: request.file,
        });
      }
      case "screenshot": {
        const secrets = await browser.pageEveryFrame(tabId, { type: "holdsSecret" });
        if (secrets.includes(true)) {
          return refusal(
            "needs_user",
            "A password or code field on this page is filled in, so no screenshot was taken.",
          );
        }
        const screenshot = await browser.screenshot(tabId);
        return {
          result: { url: owned.tab.url, screenshot: { mimeType: "image/png", ...screenshot } },
        };
      }
      case "wait": {
        const { text, ms } = request.input as Input<"wait">;
        if (text === undefined) {
          await browser.sleep(ms ?? 1_000);
          return pageResult(tabId);
        }
        const deadline = browser.now() + (ms ?? 30_000);
        for (;;) {
          if (state.stopped[request.threadId] === request.runId) return stoppedAnswer;
          // A page mid-navigation cannot answer yet.
          const found = await browser.page(tabId, { type: "hasText", text }).catch(() => false);
          if (found === true) return pageResult(tabId);
          if (browser.now() >= deadline) return refusal("failed", "That text did not appear.");
          await browser.sleep(250);
        }
      }
    }
  };

  const run = async (request: AgentBrowserRequest): Promise<Answer> => {
    if (request.runId !== null && state.stopped[request.threadId] === request.runId) {
      return stoppedAnswer;
    }
    const task = state.tasks[request.threadId];
    const waited = task?.runId === request.runId && task.needsUser;
    if (task) {
      if (task.runId !== request.runId) {
        Object.assign(task, { runId: request.runId, runSeen: false, needsUser: false });
      }
      task.denied = request.denied;
      save();
    }
    // A stuck page must not hold up the thread's later calls.
    const answer = await Promise.race([
      act(request).catch((error: unknown) =>
        refusal(
          "failed",
          `Chrome could not do that: ${error instanceof Error ? error.message : error}`,
        ),
      ),
      browser.sleep(request.timeoutMs).then(() => refusal("failed", "Chrome took too long.")),
    ]);
    if (request.runId !== null && state.stopped[request.threadId] === request.runId) {
      await close(request.threadId);
      return stoppedAnswer;
    }
    const after = state.tasks[request.threadId];
    if (answer.error?.reason === "needs_user" && after) after.needsUser = true;
    // One ping per wait, however many times the agent runs into it.
    if (after?.needsUser && !waited) {
      const message = answer.error?.message ?? "The agent is waiting for you in its tab.";
      options.needsUser(request.threadId, after.title, message, after.current);
    }
    if (after) await showBanner(after.current);
    save();
    return answer;
  };

  return {
    /** One call at a time per thread; threads run side by side. */
    handle: (request: AgentBrowserRequest): Promise<Answer> => {
      const next = (queues.get(request.threadId) ?? Promise.resolve()).then(() => run(request));
      queues.set(request.threadId, next);
      return next;
    },

    /** Closes the tabs of finished runs, keeping the one that waits on the user. */
    onThreads: async (threads: ReadonlyArray<OrchestrationV2ThreadShell>) => {
      for (const [threadId, task] of Object.entries(state.tasks)) {
        const thread = threads.find((candidate) => candidate.id === threadId);
        if (thread === undefined) {
          // One the shell never showed may simply not have reached it yet.
          if (task.runSeen) await close(threadId);
          continue;
        }
        if (thread.activeRunId === task.runId || thread.latestRunId === task.runId) {
          task.runSeen = true;
        } else if (task.runSeen) {
          // A reply started a new run, so whatever the user had to do is behind us.
          Object.assign(task, { runId: thread.latestRunId, needsUser: false });
        }
        if (!task.runSeen || !isFinished(thread)) continue;
        const status = threadStatus(thread);
        if (!task.needsUser || status === "interrupted" || status === "cancelled") {
          await close(threadId);
          continue;
        }
        const spare = task.tabIds.filter((tabId) => tabId !== task.current);
        task.tabIds = [task.current];
        await closeTabs(spare);
        await browser.release(task.current);
        await showBanner(task.current);
      }
      save();
    },

    /** Refuses the thread's current run from here on and closes its tabs. */
    stop: async (threadId: string, runId: string | null) => {
      const running = state.tasks[threadId]?.runId ?? runId;
      if (running !== null) state.stopped[threadId] = running;
      save();
      await close(threadId);
    },

    onTabCreated: async (tabId: number, openerTabId: number | undefined) => {
      if (openerTabId === undefined) return;
      const task = Object.values(state.tasks).find((each) => each.tabIds.includes(openerTabId));
      // Only a tab the agent's own click opened, in the agents window.
      if (!task || browser.now() - task.clickedAt > ADOPT_WINDOW_MS) return;
      if (!(await isOurs(tabId))) return;
      task.tabIds.push(tabId);
      task.current = tabId;
      save();
      await protect(tabId);
    },

    onTabRemoved: forget,

    /** A tab dragged out of the agents window is the user's: lift every restriction on it. */
    onTabDetached: async (tabId: number, fromWindowId: number) => {
      if (fromWindowId !== state.windowId) return;
      if (!Object.values(state.tasks).some((task) => task.tabIds.includes(tabId))) return;
      forget(tabId);
      await browser.release(tabId);
      await browser.page(tabId, { type: "banner", state: "off", title: "" }).catch(() => undefined);
    },

    /** A page loaded: guard it again and put the banner back. */
    onTabLoading: async (tabId: number) => {
      const task = Object.values(state.tasks).find((each) => each.tabIds.includes(tabId));
      if (!task || task.needsUser || !(await isOurs(tabId))) return;
      await protect(tabId).catch(() => undefined);
    },

    onTabLoaded: showBanner,

    tasks: () => state.tasks,
  };
}

export type Host = ReturnType<typeof makeHost>;
