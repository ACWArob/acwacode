/**
 * Runs the server's `browser_*` requests. Agents act only in tabs this extension opened, inside
 * one separate "kotrai agents" window, and in the one tab the user is sharing with a chat, only
 * while they share it. Nothing else in the browser is ever read or touched.
 */
import type {
  AgentBrowserInputs,
  AgentBrowserOwner,
  AgentBrowserRequest,
  AgentBrowserResponse,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import type { SharedPage } from "@t3tools/shared/sharedPage";
import { ownerOfUrl } from "@t3tools/shared/browserOwnership";

import { type ActionLog, actionLine, logAction } from "./actions.ts";
import type { PageAction, PageOutcome } from "./page/protocol.ts";
import { isFinished, threadStatus } from "./threads.ts";

/** The slice of Chrome the host drives. */
export interface Browser {
  readonly getTab: (
    tabId: number,
  ) => Promise<{ windowId: number; url: string; title: string; active: boolean } | null>;
  /** Whether the side panel is showing in that window. */
  readonly panelOpen: (windowId: number) => Promise<boolean>;
  /** A picture of the window's showing tab, without changing which one that is. */
  readonly screenshotShown: (
    windowId: number,
  ) => Promise<{ data: string; width: number; height: number }>;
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

/** What is known about a run while it holds a tab. */
export type TabUse = Omit<TaskTabs, "tabIds" | "current">;

/** The one tab of the user's own that they are sharing. */
export interface SharedTab {
  tabId: number;
  windowId: number;
  /** The chat it last went to with a message: only that thread may act on it. */
  threadId: string | null;
  /** The thread's calls mean this tab, until it opens one of its own. */
  focus: boolean;
  /** Set while a run is acting on the tab, which is when it shows the banner. */
  use: TabUse | null;
  /** The thread came back from a tab of its own, so the element numbers it holds are not this page's. */
  stale: boolean;
}

export interface HostState {
  /** The agents window, once one has been opened. */
  windowId: number | null;
  tasks: Record<string, TaskTabs>;
  /** Runs the user stopped; their late calls are refused. */
  stopped: Record<string, string>;
  shared: SharedTab | null;
  /** Chats asked for a draft: they get no browser until the user sends them something else. */
  drafting: Record<string, boolean>;
  /** Threads that lost the shared tab, until they ask for one of their own. */
  unshared: Record<string, boolean>;
  /** The window where changing tabs ended the sharing, so the panel can offer the new one. */
  switchedIn: number | null;
  /** What each chat's agent did in the browser, for its step lines. */
  actions: ActionLog;
}

export const emptyHostState = (): HostState => ({
  windowId: null,
  tasks: {},
  stopped: {},
  shared: null,
  drafting: {},
  unshared: {},
  switchedIn: null,
  actions: {},
});

type Answer = Pick<AgentBrowserResponse, "result" | "error">;
type Input<O extends keyof typeof AgentBrowserInputs> = (typeof AgentBrowserInputs)[O]["Type"];

const refusal = (reason: NonNullable<Answer["error"]>["reason"], message: string): Answer => ({
  error: { reason, message },
});

const stoppedAnswer = refusal("blocked", "The user stopped this task. Do not continue it.");
const noTab = refusal("stale_ref", "You have no browser tab; call browser_open first.");
const unsharedAnswer = refusal(
  "blocked",
  "The user is no longer sharing their tab with you, so you cannot use it. Ask them to share it again, or call browser_open for a tab of your own.",
);
const draftingAnswer = refusal(
  "blocked",
  "The user asked for a draft only. Nothing runs until they press Start on it, so do not use the browser: just reply with the draft. If they have since asked you to act, they need to say so from the kotrai Chrome panel.",
);
const unplacedAnswer = refusal(
  "blocked",
  "kotrai cannot yet tell whether you work for a chat that is only drafting. Try again in a moment.",
);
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
  /** Who delegated to whom, so a drafting chat cannot browse through a child. */
  let parents = new Map<string, string | null>();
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

  const taskWith = (tabId: number) =>
    Object.values(state.tasks).find((each) => each.tabIds.includes(tabId));

  /** Who is acting on a tab: a task in its own, or a chat's run on the shared one. */
  const useOf = (tabId: number): TabUse | undefined =>
    taskWith(tabId) ??
    (state.shared?.tabId === tabId ? (state.shared.use ?? undefined) : undefined);

  const protect = async (tabId: number) => {
    const use = useOf(tabId);
    if (use === undefined) return;
    await browser.protect(tabId, use.denied);
    // Let go while the guards were going on: nothing else would take them off.
    if (useOf(tabId) === undefined) await browser.release(tabId);
  };

  const clearBanner = (tabId: number) =>
    browser.page(tabId, { type: "banner", state: "off", title: "" }).catch(() => undefined);

  /** The user's tab behaves as usual again. */
  const releaseUse = async (share: SharedTab) => {
    if (share.use === null) return;
    share.use = null;
    save();
    await browser.release(share.tabId).catch(() => undefined);
    await clearBanner(share.tabId);
  };

  /** Swapped before anything is awaited, so a Stop or an unshare right behind sees the new one. */
  const setShare = async (next: SharedTab | null) => {
    const share = state.shared;
    state.shared = next;
    // A thread's next call meant that tab, so it must not land on another one.
    if (share?.threadId != null && share.focus && share.threadId !== next?.threadId) {
      state.unshared[share.threadId] = true;
    }
    save();
    if (share !== null) await releaseUse(share);
  };

  const endShare = () => setShare(null);

  /** The shared tab, while it is still the one showing beside an open panel. */
  const sharedTab = async (share: SharedTab) => {
    const tab = await browser.getTab(share.tabId);
    const showing =
      tab !== null &&
      tab.active &&
      tab.windowId === share.windowId &&
      (await browser.panelOpen(share.windowId));
    if (state.shared !== share) return null;
    if (showing) return tab;
    await endShare();
    return null;
  };

  const focusedShare = (threadId: string) =>
    state.shared?.threadId === threadId && state.shared.focus ? state.shared : null;

  /** What the thread's calls act on now, with the tab that shows it. */
  const holderOf = (threadId: string) => {
    const share = focusedShare(threadId);
    if (share !== null) {
      return share.use === null ? null : { use: share.use, tabId: share.tabId };
    }
    const task = state.tasks[threadId];
    return task === undefined ? null : { use: task, tabId: task.current };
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
    const use = useOf(tabId);
    if (!use) return;
    const acting = taskWith(tabId) ? "controlling" : "using";
    await browser
      .page(tabId, { type: "banner", state: use.needsUser ? "waiting" : acting, title: use.title })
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

  const newUse = (request: AgentBrowserRequest): TabUse => ({
    title: `${request.agent}: ${request.title}`.slice(0, TITLE_CHARS),
    runId: request.runId,
    runSeen: false,
    needsUser: false,
    clickedAt: 0,
    denied: request.denied,
  });

  const open = async (request: AgentBrowserRequest): Promise<Answer> => {
    const { url } = request.input as Input<"open">;
    if (!/^https?:\/\//i.test(url)) return refusal("blocked", "Only http and https pages.");
    const refused = ownedByOther(request, url);
    if (refused) return refused;
    delete state.unshared[request.threadId];
    const share = focusedShare(request.threadId);
    if (share !== null) {
      // Opening never navigates the user's tab: the agent moves to one of its own.
      share.focus = false;
      await releaseUse(share);
    }
    let owned = await currentTab(request.threadId);
    if (owned === null) {
      const tabId = await openTab();
      state.tasks[request.threadId] = { tabIds: [tabId], current: tabId, ...newUse(request) };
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

  const returnTo = (share: SharedTab) => {
    share.stale ||= !share.focus;
    share.focus = true;
  };

  const done = async (request: AgentBrowserRequest): Promise<Answer> => {
    const { keepOpen } = request.input as Input<"done">;
    delete state.unshared[request.threadId];
    const share = focusedShare(request.threadId);
    if (share !== null) {
      // The user's tab is never closed.
      if (keepOpen && share.use) share.use.needsUser = true;
      else await releaseUse(share);
      return { result: { url: "", title: "", note: "That is the user's tab, so it stays open." } };
    }
    const task = state.tasks[request.threadId];
    if (keepOpen && task) {
      task.needsUser = true;
      return { result: { url: "", title: "", note: "The tab stays open for the user." } };
    }
    await close(request.threadId);
    // Back to the shared tab, if this thread still has one.
    if (state.shared?.threadId === request.threadId) returnTo(state.shared);
    return { result: { url: "", title: "", note: "Your tabs are closed." } };
  };

  /** The tab a call acts on: the shared one while it is shared with the thread, else its own. */
  const seatFor = async (request: AgentBrowserRequest) => {
    const share = focusedShare(request.threadId);
    if (share === null) {
      if (state.unshared[request.threadId]) return unsharedAnswer;
      const owned = await currentTab(request.threadId);
      return owned === null ? noTab : { ...owned, use: owned.task, share: null };
    }
    const tab = await sharedTab(share);
    if (tab === null) return unsharedAnswer;
    if (share.use === null) {
      share.use = newUse(request);
      save();
    }
    return { tabId: share.tabId, tab, use: share.use, share };
  };

  const act = async (request: AgentBrowserRequest, seen: { target?: string }): Promise<Answer> => {
    if (request.operation === "open") return open(request);
    if (request.operation === "done") return done(request);
    const seat = await seatFor(request);
    if (!("tabId" in seat)) return seat;
    const { tabId, use, share } = seat;
    const previous = seat.tab.url;
    if (!/^https?:\/\//i.test(previous)) {
      return refusal("blocked", "This tab is not on a web page; call browser_open.");
    }
    const refused = ownedByOther(request, previous);
    if (refused) return refused;
    if (share?.stale && "ref" in (request.input as object)) {
      return refusal("stale_ref", "You are back on the user's tab; call browser_read first.");
    }
    /**
     * Sharing can end, or the run be stopped or finish, at any moment: nothing may be done to the
     * user's tab or reported from it after that.
     */
    const lost = async () =>
      share !== null &&
      (share.use !== use ||
        state.stopped[request.threadId] === request.runId ||
        (await sharedTab(share)) === null);
    const unlessLost = async (answer: Answer) => ((await lost()) ? unsharedAnswer : answer);
    await protect(tabId);
    if (await lost()) return unsharedAnswer;
    const current = () =>
      share === null ? (state.tasks[request.threadId]?.current ?? tabId) : tabId;

    const onPage = async (action: PageAction): Promise<Answer> => {
      if (await lost()) return unsharedAnswer;
      const outcome = (await browser.page(tabId, action)) as PageOutcome;
      if (await lost()) return unsharedAnswer;
      if (outcome.target) seen.target = outcome.target;
      return outcome.ok ? { result: outcome.result } : refusal(outcome.reason, outcome.message);
    };
    const thenSettle = async (action: PageAction) => {
      use.clickedAt = browser.now();
      const answer = await onPage(action);
      if (answer.error) return answer;
      await browser.settle(tabId);
      if (await lost()) return unsharedAnswer;
      if (await browser.isBlockedDownload(tabId)) return afterBlockedDownload(tabId, previous);
      const landed = ownedByOther(request, (await browser.getTab(current()))?.url ?? "");
      if (landed) {
        await browser.navigate(current(), previous);
        return landed;
      }
      return unlessLost(await pageResult(current()));
    };

    switch (request.operation) {
      case "read": {
        const { offset = 0, budget } = request.input as Input<"read"> & { budget?: number };
        const answer = await onPage({
          type: "read",
          offset,
          ...(budget === undefined ? {} : { budget }),
          ...(share === null ? {} : { shared: true }),
        });
        if (share && !answer.error) share.stale = false;
        return answer;
      }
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
        if (await lost()) return unsharedAnswer;
        const screenshot =
          share === null
            ? await browser.screenshot(tabId)
            : await browser.screenshotShown(share.windowId);
        if (await lost()) return unsharedAnswer;
        return {
          result: { url: previous, screenshot: { mimeType: "image/png", ...screenshot } },
        };
      }
      case "wait": {
        const { text, ms } = request.input as Input<"wait">;
        if (text === undefined) {
          await browser.sleep(ms ?? 1_000);
          return unlessLost(await pageResult(tabId));
        }
        const deadline = browser.now() + (ms ?? 30_000);
        for (;;) {
          if (state.stopped[request.threadId] === request.runId) return stoppedAnswer;
          if (await lost()) return unsharedAnswer;
          // A page mid-navigation cannot answer yet.
          const found = await browser
            .page(tabId, { type: "hasText", text, ...(share === null ? {} : { shared: true }) })
            .catch(() => false);
          if (found === true) return unlessLost(await pageResult(tabId));
          if (browser.now() >= deadline) return refusal("failed", "That text did not appear.");
          await browser.sleep(250);
        }
      }
    }
  };

  const isDrafting = (threadId: string) => {
    let current: string | null | undefined = threadId;
    for (let depth = 0; current && depth < 10; depth += 1) {
      if (state.drafting[current]) return true;
      current = parents.get(current);
    }
    return false;
  };

  const run = async (request: AgentBrowserRequest): Promise<Answer> => {
    if (isDrafting(request.threadId)) return draftingAnswer;
    // A brand new delegate can call before its parent is known.
    if (Object.keys(state.drafting).length > 0 && !parents.has(request.threadId)) {
      return unplacedAnswer;
    }
    if (request.runId !== null && state.stopped[request.threadId] === request.runId) {
      return stoppedAnswer;
    }
    const before = holderOf(request.threadId)?.use;
    const waited = before?.runId === request.runId && before.needsUser;
    const share = state.shared?.threadId === request.threadId ? state.shared : null;
    for (const use of [state.tasks[request.threadId], share?.use]) {
      if (!use) continue;
      if (use.runId !== request.runId) {
        Object.assign(use, { runId: request.runId, runSeen: false, needsUser: false });
      }
      use.denied = request.denied;
    }
    save();
    const seen: { target?: string } = {};
    const started = browser.now();
    const note = (answer: Answer | null) => {
      logAction(state.actions, request.threadId, {
        id: request.requestId,
        at: started,
        ...actionLine(request, answer, seen.target),
      });
      save();
    };
    note(null);
    // A stuck page must not hold up the thread's later calls.
    const answer = await Promise.race([
      act(request, seen).catch((error: unknown) =>
        refusal(
          "failed",
          `Chrome could not do that: ${error instanceof Error ? error.message : error}`,
        ),
      ),
      browser.sleep(request.timeoutMs).then(() => refusal("failed", "Chrome took too long.")),
    ]);
    if (request.runId !== null && state.stopped[request.threadId] === request.runId) {
      note(stoppedAnswer);
      await stopHolding(request.threadId);
      return stoppedAnswer;
    }
    note(answer);
    const after = holderOf(request.threadId);
    if (answer.error?.reason === "needs_user" && after) after.use.needsUser = true;
    // One ping per wait, however many times the agent runs into it.
    if (after?.use.needsUser && !waited) {
      const message = answer.error?.message ?? "The agent is waiting for you in its tab.";
      options.needsUser(request.threadId, after.use.title, message, after.tabId);
    }
    if (after) await showBanner(after.tabId);
    save();
    return answer;
  };

  /** Everything a thread holds: its own tabs close, and the user's is let go. */
  const stopHolding = async (threadId: string) => {
    if (state.shared?.threadId === threadId) await releaseUse(state.shared);
    await close(threadId);
  };

  /** Where a run holding a tab stands, according to the shell. */
  const follow = (use: TabUse, thread: OrchestrationV2ThreadShell | undefined) => {
    // One the shell never showed may simply not have reached it yet.
    if (thread === undefined) return use.runSeen ? "over" : "running";
    if (thread.activeRunId === use.runId || thread.latestRunId === use.runId) {
      use.runSeen = true;
    } else if (use.runSeen) {
      // A reply started a new run, so whatever the user had to do is behind us.
      Object.assign(use, { runId: thread.latestRunId, needsUser: false });
    }
    if (!use.runSeen || !isFinished(thread)) return "running";
    const status = threadStatus(thread);
    return !use.needsUser || status === "interrupted" || status === "cancelled"
      ? "over"
      : "waiting";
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
      parents = new Map(threads.map((thread) => [thread.id, thread.lineage.parentThreadId]));
      const find = (threadId: string) => threads.find((candidate) => candidate.id === threadId);
      for (const [threadId, task] of Object.entries(state.tasks)) {
        const standing = follow(task, find(threadId));
        if (standing === "running") continue;
        if (standing === "over") {
          await close(threadId);
          continue;
        }
        const spare = task.tabIds.filter((tabId) => tabId !== task.current);
        task.tabIds = [task.current];
        await closeTabs(spare);
        await browser.release(task.current);
        await showBanner(task.current);
      }
      const share = state.shared;
      if (share?.use && share.threadId !== null) {
        const standing = follow(share.use, find(share.threadId));
        if (standing === "over") await releaseUse(share);
        else if (standing === "waiting") {
          await browser.release(share.tabId);
          await showBanner(share.tabId);
        }
      }
      save();
    },

    /** Refuses the thread's current run from here on and lets go of its tabs. */
    stop: async (threadId: string, runId: string | null) => {
      const share = state.shared?.threadId === threadId ? state.shared : null;
      const running = state.tasks[threadId]?.runId ?? share?.use?.runId ?? runId;
      if (running !== null) state.stopped[threadId] = running;
      save();
      await stopHolding(threadId);
    },

    /** The user turned sharing on for the tab they are on. Returns why not, if it cannot be. */
    share: async (tabId: number, windowId: number) => {
      const tab = await browser.getTab(tabId);
      if (tab === null || tab.windowId !== windowId || !tab.active) {
        return "That is no longer the tab you are on.";
      }
      if (windowId === state.windowId) return "That tab already belongs to an agent.";
      if (!/^https?:\/\//i.test(tab.url)) return "Chrome does not let extensions read this page.";
      state.switchedIn = null;
      await setShare({ tabId, windowId, threadId: null, focus: true, use: null, stale: false });
      return "";
    },

    /** Returns whether the chat was drafting until now. */
    setDrafting: (threadId: string, on: boolean) => {
      const was = state.drafting[threadId] === true;
      if (on) state.drafting[threadId] = true;
      else delete state.drafting[threadId];
      save();
      return was;
    },

    unshare: async (windowId?: number) => {
      if (windowId !== undefined && state.shared?.windowId !== windowId) return;
      state.switchedIn = null;
      await endShare();
      save();
    },

    /**
     * Reads the shared tab to go with a message, and gives that message's thread the tab. Null
     * when the panel's window is no longer sharing one.
     */
    sendShared: async (
      threadId: string,
      windowId: number,
      tabId?: number,
      url?: string,
      supplied?: SharedPage | null,
    ): Promise<SharedPage | null> => {
      let share = state.shared;
      if (share?.windowId !== windowId || (tabId !== undefined && share.tabId !== tabId))
        return null;
      const before = await sharedTab(share);
      if (!before || (url !== undefined && before.url !== url)) return null;
      const page = supplied ?? ((await browser.page(share.tabId, { type: "share" })) as SharedPage);
      const after = await sharedTab(share);
      if (!after || after.url !== before.url) return null;
      delete state.unshared[threadId];
      if (share.threadId !== null && share.threadId !== threadId) {
        // A new object, so a call the previous chat has under way is refused.
        share = { ...share, threadId, focus: true, use: null, stale: false };
        await setShare(share);
        return state.shared === share ? page : null;
      }
      share.threadId = threadId;
      returnTo(share);
      save();
      return page;
    },

    onTabActivated: async (tabId: number, windowId: number) => {
      if (state.shared?.windowId !== windowId || state.shared.tabId === tabId) return;
      state.switchedIn = windowId;
      await endShare();
    },

    onPanelClosed: async (windowId: number) => {
      if (state.shared?.windowId === windowId) await endShare();
    },

    onTabCreated: async (tabId: number, openerTabId: number | undefined) => {
      if (openerTabId === undefined) return;
      const task = taskWith(openerTabId);
      // Only a tab the agent's own click opened, in the agents window.
      if (!task || browser.now() - task.clickedAt > ADOPT_WINDOW_MS) return;
      if (!(await isOurs(tabId))) return;
      task.tabIds.push(tabId);
      task.current = tabId;
      save();
      await protect(tabId);
    },

    onTabRemoved: async (tabId: number) => {
      forget(tabId);
      if (state.shared?.tabId === tabId) await endShare();
    },

    /** A tab dragged out of the agents window is the user's: lift every restriction on it. */
    onTabDetached: async (tabId: number, fromWindowId: number) => {
      if (state.shared?.tabId === tabId) return endShare();
      if (fromWindowId !== state.windowId) return;
      if (!Object.values(state.tasks).some((task) => task.tabIds.includes(tabId))) return;
      forget(tabId);
      await browser.release(tabId);
      await clearBanner(tabId);
    },

    /** A page loaded: guard it again and put the banner back. */
    onTabLoading: async (tabId: number) => {
      const use = useOf(tabId);
      if (!use || use.needsUser || (taskWith(tabId) && !(await isOurs(tabId)))) return;
      await protect(tabId).catch(() => undefined);
    },

    onTabLoaded: showBanner,

    tasks: () => state.tasks,
  };
}

export type Host = ReturnType<typeof makeHost>;
