import {
  type AgentBrowserRequest,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type Browser, emptyHostState, makeHost } from "./host.ts";
import type { PageAction, PageOutcome } from "./page/protocol.ts";

interface FakeTab {
  windowId: number;
  url: string;
  title: string;
  active?: boolean;
}

const USER_WINDOW = 1;

/** Chrome with the user's own window and tab (id 1), which nothing here may touch. */
const setup = () => {
  const tabs = new Map<number, FakeTab>([
    [1, { windowId: USER_WINDOW, url: "https://bank.example/", title: "Bank" }],
  ]);
  const touched = new Set<number>();
  const windows: Array<number> = [];
  const released: Array<number> = [];
  const guarded = new Set<number>();
  const pings: Array<string> = [];
  const fake = {
    outcome: (_action: PageAction): unknown =>
      ({ ok: true, result: { url: "https://example.com/", title: "Page" } }) satisfies PageOutcome,
    secrets: false,
    redirect: undefined as string | undefined,
    download: false,
    time: 10_000,
    actions: [] as Array<PageAction>,
    banners: [] as Array<string>,
    lastTab: 1,
    denied: [] as Array<string>,
    opening: undefined as Promise<void> | undefined,
    panels: new Set([USER_WINDOW]),
    shown: [] as Array<number>,
  };
  const touch = (tabId: number) => {
    touched.add(tabId);
    return tabs.get(tabId)!;
  };
  /** Chrome drops a window along with its last tab. */
  const windowIsOpen = (windowId: number) =>
    [...tabs.values()].some((tab) => tab.windowId === windowId);
  const browser: Browser = {
    getTab: async (tabId) => {
      const tab = tabs.get(tabId);
      return tab ? { ...tab, active: tab.active === true } : null;
    },
    panelOpen: async (windowId) => fake.panels.has(windowId),
    screenshotShown: async (windowId) => {
      fake.shown.push(windowId);
      return { data: "shown", width: 1, height: 1 };
    },
    openTab: async (windowId) => {
      await fake.opening;
      let target = windowId;
      if (target === null || !windowIsOpen(target)) {
        target = 100 + windows.length;
        windows.push(target);
      }
      const tabId = ++fake.lastTab;
      tabs.set(tabId, { windowId: target, url: "about:blank", title: "" });
      return { tabId, windowId: target };
    },
    navigate: async (tabId, url) => void (touch(tabId).url = fake.redirect ?? url),
    settle: async () => {},
    protect: async (tabId, denied) => {
      guarded.add(tabId);
      touched.add(tabId);
      fake.denied = denied.flatMap((owner) => owner.owns);
    },
    release: async (tabId) => {
      guarded.delete(tabId);
      released.push(tabId);
    },
    isBlockedDownload: async () => fake.download,
    page: async (tabId, action) => {
      touch(tabId);
      if (action.type === "banner") return void fake.banners.push(action.state);
      fake.actions.push(action);
      return fake.outcome(action);
    },
    pageEveryFrame: async () => [false, fake.secrets],
    screenshot: async () => ({ data: "png", width: 1, height: 1 }),
    closeTabs: async (ids) => ids.forEach((id) => tabs.delete(id)),
    // Only the call deadline is this long here; it must not win the race.
    sleep: (ms) => (ms >= 30_000 ? new Promise(() => {}) : Promise.resolve()),
    now: () => (fake.time += 1),
  };
  const state = emptyHostState();
  const host = makeHost({
    browser,
    state,
    save: () => {},
    needsUser: (_threadId, _title, message) => pings.push(message),
  });
  return { host, state, tabs, touched, windows, windowIsOpen, released, guarded, pings, fake };
};

let requests = 0;
const request = (
  operation: AgentBrowserRequest["operation"],
  input: unknown,
  overrides: Partial<AgentBrowserRequest> = {},
): AgentBrowserRequest => ({
  requestId: `r${++requests}`,
  threadId: ThreadId.make("t1"),
  runId: "run-1",
  agent: "Claude",
  title: "Fill a form",
  denied: [],
  operation,
  input,
  timeoutMs: 30_000,
  ...overrides,
});

const open = (overrides: Partial<AgentBrowserRequest> = {}, url = "https://example.com/") =>
  request("open", { url }, overrides);

const shell = (
  status: string,
  latestRunId = "run-1",
  id = "t1",
  parentThreadId: string | null = null,
) =>
  ({
    id,
    lineage: { parentThreadId },
    status,
    latestRunId,
    pendingRuntimeRequest: null,
  }) as unknown as OrchestrationV2ThreadShell;

describe("browser host", () => {
  it("forwards each tool to the thread's own tab and returns the page's answer", async () => {
    const { host, fake } = setup();
    await host.handle(open());
    await host.handle(request("read", { offset: 5 }));
    await host.handle(request("click", { ref: 2 }));
    await host.handle(request("type", { ref: 3, text: "hi" }));
    await host.handle(request("select", { ref: 4, value: "b" }));
    await host.handle(request("scroll", {}));
    const file = { name: "a.txt", mimeType: "text/plain", base64: "aGk=" };
    await host.handle(request("upload", { ref: 5 }, { file }));
    expect(fake.actions).toEqual([
      { type: "read", offset: 5 },
      { type: "click", ref: 2 },
      { type: "type", ref: 3, text: "hi", submit: false },
      { type: "select", ref: 4, value: "b" },
      { type: "scroll", ref: undefined, direction: "down" },
      { type: "upload", ref: 5, file },
    ]);
    expect(await host.handle(request("screenshot", undefined))).toMatchObject({
      result: { screenshot: { mimeType: "image/png", data: "png" } },
    });
  });

  it("logs each call for the chat's step lines, naming what was acted on or refused", async () => {
    const { host, fake, state } = setup();
    await host.handle(open());
    fake.outcome = () => ({
      ok: true,
      target: "Apply",
      result: { url: "https://example.com/", title: "Page" },
    });
    await host.handle(request("click", { ref: 2 }));
    fake.outcome = () => ({
      ok: false,
      reason: "needs_user",
      target: "Password",
      message: "That is a password field.",
    });
    await host.handle(request("type", { ref: 3, text: "hunter2" }));
    expect(state.actions.t1!.map(({ label, detail }) => [label, detail])).toEqual([
      ["Opened example.com", undefined],
      ["Clicked “Apply”", undefined],
      ["Could not type into “Password”", "That is a password field."],
    ]);
    expect(JSON.stringify(state.actions)).not.toContain("hunter2");
  });

  it("works in one window of its own, with a tab per thread, and never touches other tabs", async () => {
    const { host, windows, windowIsOpen, touched, tabs } = setup();
    expect((await host.handle(request("read", {}))).error?.reason).toBe("stale_ref");
    await Promise.all([host.handle(open()), host.handle(open({ threadId: ThreadId.make("t2") }))]);
    expect(windows).toEqual([100]);
    expect([...tabs.values()].map((tab) => tab.windowId)).toEqual([USER_WINDOW, 100, 100]);
    await host.handle(request("done", {}));
    expect(windowIsOpen(100)).toBe(true);
    await host.handle(request("done", {}, { threadId: ThreadId.make("t2") }));
    expect(windowIsOpen(100)).toBe(false);
    // The next task gets a fresh window, not the user's.
    await host.handle(open({ runId: "run-2" }));
    expect(windows).toEqual([100, 101]);
    expect(touched.has(1)).toBe(false);
    expect([...tabs.keys()][0]).toBe(1);
  });

  it("leaves a tab alone once the user drags it into their own window", async () => {
    const { host, tabs, fake } = setup();
    await host.handle(open());
    tabs.get(2)!.windowId = USER_WINDOW;
    expect((await host.handle(request("read", {}))).error?.reason).toBe("stale_ref");
    expect(fake.actions).toEqual([]);
    await host.handle(request("done", {}));
    expect(tabs.has(2)).toBe(true);
  });

  it("lifts the restrictions on a tab the user drags out", async () => {
    const { host, tabs, released, fake } = setup();
    await host.handle(open());
    tabs.get(2)!.windowId = USER_WINDOW;
    await host.onTabDetached(2, 100);
    expect(released).toContain(2);
    expect(fake.banners.at(-1)).toBe("off");
    expect(host.tasks()).toEqual({});
  });

  it("closes the tab when Stop arrives while it is still opening", async () => {
    const { host, tabs, fake } = setup();
    let opened = () => {};
    fake.opening = new Promise<void>((resolve) => (opened = resolve));
    const call = host.handle(open());
    await host.stop("t1", "run-1");
    opened();
    expect((await call).error?.message).toContain("stopped");
    expect([...tabs.keys()]).toEqual([1]);
  });

  it("adopts only tabs the agent's own click opened in its window", async () => {
    const { host, tabs, fake } = setup();
    await host.handle(open());
    tabs.set(7, { windowId: 100, url: "https://example.com/new", title: "" });
    await host.onTabCreated(7, 2);
    expect(host.tasks().t1?.tabIds).toEqual([2]);
    await host.handle(request("click", { ref: 1 }));
    await host.onTabCreated(7, 2);
    expect(host.tasks().t1?.current).toBe(7);
    // A popup in another window, or a tab the user opens later, is not the agent's.
    tabs.set(8, { windowId: USER_WINDOW, url: "", title: "" });
    await host.onTabCreated(8, 7);
    fake.time += 10_000;
    tabs.set(9, { windowId: 100, url: "", title: "" });
    await host.onTabCreated(9, 7);
    expect(host.tasks().t1?.tabIds).toEqual([2, 7]);
  });

  it("refuses another lane's site, before loading it and after a redirect", async () => {
    const { host, tabs, fake } = setup();
    const denied = [{ lane: "Shop", owns: ["shop.test"] }];
    const refused = await host.handle(open({ denied }, "https://shop.test/"));
    expect(refused.error?.message).toBe("shop.test is owned by Shop, ask Adam.");
    expect(tabs.size).toBe(1);
    fake.redirect = "https://shop.test/cart";
    expect((await host.handle(open({ denied }))).error?.reason).toBe("blocked");
    fake.redirect = undefined;
    await host.handle(open({ denied }));
    expect(fake.denied).toEqual(["shop.test"]);
    fake.outcome = () => {
      tabs.get(2)!.url = "https://shop.test/clicked";
      return { ok: true, result: { url: "", title: "" } };
    };
    expect((await host.handle(request("click", { ref: 1 }, { denied }))).error?.reason).toBe(
      "blocked",
    );
    expect(tabs.get(2)!.url).toBe("https://example.com/");
    fake.actions.length = 0;
    tabs.get(2)!.url = "https://shop.test/followed";
    expect((await host.handle(request("read", {}, { denied }))).error?.reason).toBe("blocked");
    expect(fake.actions).toEqual([]);
  });

  it("pings the user and keeps the tab while a login waits, until a reply", async () => {
    const { host, fake, pings, tabs, released } = setup();
    await host.handle(open());
    fake.outcome = () => ({ ok: false, reason: "needs_user", message: "password field" });
    expect((await host.handle(request("type", { ref: 1, text: "x" }))).error?.reason).toBe(
      "needs_user",
    );
    await host.handle(request("click", { ref: 1 }));
    await host.handle(request("done", { keepOpen: true }));
    expect(pings).toEqual(["password field"]);
    await host.onThreads([shell("running")]);
    await host.onThreads([shell("completed")]);
    expect(tabs.has(2)).toBe(true);
    expect(released).toContain(2);
    expect(fake.banners.at(-1)).toBe("waiting");
    // The user logs in and replies; the run that follows closes the group when it ends.
    await host.onThreads([shell("running", "run-2")]);
    await host.onThreads([shell("completed", "run-2")]);
    expect(tabs.has(2)).toBe(false);
  });

  it("closes a finished run's tabs, but not on a shell still showing the run before", async () => {
    const { host, tabs } = setup();
    await host.handle(open({ runId: "run-2" }));
    await host.onThreads([shell("completed", "run-1")]);
    expect(tabs.has(2)).toBe(true);
    await host.onThreads([shell("waiting", "run-2")]);
    await host.onThreads([{ ...shell("completed", "run-2"), pendingRuntimeRequest: {} as never }]);
    expect(tabs.has(2)).toBe(true);
    await host.onThreads([shell("failed", "run-2")]);
    expect(tabs.has(2)).toBe(false);
  });

  it("stops a run: closes its tabs and refuses its late calls", async () => {
    const { host, tabs } = setup();
    await host.handle(open());
    await host.stop("t1", "run-1");
    expect(tabs.has(2)).toBe(false);
    expect((await host.handle(open())).error?.message).toContain("stopped");
    expect((await host.handle(open({ runId: "run-2" }))).error).toBeUndefined();
  });

  it("takes no screenshot while any frame holds a secret, and reports blocked downloads", async () => {
    const { host, fake, pings } = setup();
    await host.handle(open());
    fake.secrets = true;
    expect((await host.handle(request("screenshot", undefined))).error?.reason).toBe("needs_user");
    fake.download = true;
    expect(
      (await host.handle(request("click", { ref: 1 }, { runId: "run-2" }))).error?.message,
    ).toContain("download");
    expect(pings).toHaveLength(2);
  });
});

const DOCS = 10;
const unshared = "no longer sharing";

/** The user reads a page in their own window, next to the bank tab, with the panel open. */
const sharing = async () => {
  const made = setup();
  const { host, tabs, fake } = made;
  tabs.set(DOCS, {
    windowId: USER_WINDOW,
    url: "https://docs.example/",
    title: "Docs",
    active: true,
  });
  fake.outcome = (action) =>
    action.type === "share"
      ? { url: "https://docs.example/", title: "Docs", selection: "", text: "Words" }
      : { ok: true, result: { url: "https://docs.example/", title: "Docs" } };
  const switchTo = async (tabId: number) => {
    for (const [id, tab] of tabs) if (tab.windowId === USER_WINDOW) tab.active = id === tabId;
    await host.onTabActivated(tabId, USER_WINDOW);
  };
  expect(await host.share(DOCS, USER_WINDOW)).toBe("");
  return { ...made, switchTo };
};

const click = (overrides: Partial<AgentBrowserRequest> = {}) =>
  request("click", { ref: 1 }, overrides);

describe("the shared tab", () => {
  it("is acted on only by the chat it was sent to, and no other tab of the user's is", async () => {
    const { host, touched, fake } = await sharing();
    // Sharing alone gives no agent anything.
    expect((await host.handle(click())).error?.message).toContain("browser_open");
    expect(touched.size).toBe(0);
    expect(await host.sendShared("t1", USER_WINDOW)).toMatchObject({ text: "Words" });
    expect((await host.handle(click())).error).toBeUndefined();
    await host.handle(request("read", {}));
    expect(fake.actions.at(-1)).toEqual({ type: "read", offset: 0, shared: true });
    expect(fake.banners.at(-1)).toBe("using");
    const other = await host.handle(click({ threadId: ThreadId.make("t2") }));
    expect(other.error).toBeDefined();
    expect([...touched]).toEqual([DOCS]);
  });

  it("stays open when the agent is done, and is photographed without being switched to", async () => {
    const { host, tabs, fake, released } = await sharing();
    await host.sendShared("t1", USER_WINDOW);
    await host.handle(request("screenshot", undefined));
    expect(fake.shown).toEqual([USER_WINDOW]);
    await host.handle(request("done", {}));
    expect(tabs.has(DOCS)).toBe(true);
    expect(released).toContain(DOCS);
    expect(fake.banners.at(-1)).toBe("off");
  });

  it("is never navigated by browser_open, which works in the agents window instead", async () => {
    const { host, tabs } = await sharing();
    await host.sendShared("t1", USER_WINDOW);
    await host.handle(click());
    await host.handle(open());
    expect(tabs.get(DOCS)?.url).toBe("https://docs.example/");
    const own = host.tasks().t1!.current;
    expect(tabs.get(own)?.windowId).toBe(100);
    await host.handle(request("done", {}));
    expect(tabs.has(own)).toBe(false);
    await host.handle(request("read", {}));
    expect((await host.handle(click())).error).toBeUndefined();
    expect(tabs.has(DOCS)).toBe(true);
  });

  type Sharing = Awaited<ReturnType<typeof sharing>>;

  it.each<[string, (made: Sharing) => Promise<unknown>]>([
    ["sharing is turned off", ({ host }) => host.unshare()],
    [
      "the user switches tabs, even if they switch back",
      async ({ switchTo }) => {
        await switchTo(1);
        await switchTo(DOCS);
      },
    ],
    ["the panel closes", ({ host }) => host.onPanelClosed(USER_WINDOW)],
    [
      "the tab changed before Chrome said so",
      async ({ tabs }) => void (tabs.get(DOCS)!.active = false),
    ],
    ["the panel is gone before Chrome said so", async ({ fake }) => fake.panels.clear()],
    ["the tab is dragged to another window", ({ host }) => host.onTabDetached(DOCS, USER_WINDOW)],
  ])("is out of reach once %s", async (_when, end) => {
    const made = await sharing();
    const { host, fake, released } = made;
    await host.sendShared("t1", USER_WINDOW);
    await host.handle(click());
    await end(made);
    const before = fake.actions.length;
    for (const call of [click(), request("read", {}), request("screenshot", undefined)]) {
      expect((await host.handle(call)).error?.message).toContain(unshared);
    }
    expect(fake.actions.length).toBe(before);
    expect(fake.shown).toEqual([]);
    expect(released).toContain(DOCS);
  });

  it("is not read for the agent when sharing ends during the call", async () => {
    const { host, fake } = await sharing();
    await host.sendShared("t1", USER_WINDOW);
    const answer = fake.outcome;
    fake.outcome = (action) => {
      if (action.type === "read") void host.unshare();
      return answer(action);
    };
    const read = await host.handle(request("read", {}));
    expect(read.result).toBeUndefined();
    expect(read.error?.message).toContain(unshared);
  });

  it.each<[string, (made: Sharing) => Promise<unknown>]>([
    ["Stop", ({ host }) => host.stop("t1", "run-1")],
    ["unsharing", ({ host }) => host.unshare()],
  ])("is left unguarded and unreported when %s lands during a click", async (_name, end) => {
    const made = await sharing();
    const { host, fake, released } = made;
    await host.sendShared("t1", USER_WINDOW);
    const answer = fake.outcome;
    let ended: Promise<unknown> = Promise.resolve();
    fake.outcome = (action) => {
      if (action.type === "click") ended = end(made);
      return answer(action);
    };
    const clicked = await host.handle(click());
    await ended;
    expect(clicked.result).toBeUndefined();
    // Every guard that went on came off again.
    expect(made.guarded.has(DOCS)).toBe(false);
    expect(released).toContain(DOCS);
  });

  it("asks for a fresh read before using element numbers after the agent's own tab", async () => {
    const { host } = await sharing();
    await host.sendShared("t1", USER_WINDOW);
    await host.handle(open());
    await host.sendShared("t1", USER_WINDOW);
    expect((await host.handle(click())).error?.reason).toBe("stale_ref");
    await host.handle(request("read", {}));
    expect((await host.handle(click())).error).toBeUndefined();
  });

  it("falls back to no other tab of the agent's own when it is taken back", async () => {
    const { host, fake } = await sharing();
    await host.handle(open());
    await host.sendShared("t1", USER_WINDOW);
    await host.unshare();
    const before = fake.actions.length;
    expect((await host.handle(click())).error?.message).toContain(unshared);
    expect(fake.actions.length).toBe(before);
  });

  it("is refused to a run the user stopped, and let go when a run finishes", async () => {
    const { host, released } = await sharing();
    await host.sendShared("t1", USER_WINDOW);
    await host.handle(click());
    await host.onThreads([shell("running")]);
    await host.onThreads([shell("completed")]);
    expect(released).toEqual([DOCS]);
    await host.stop("t1", "run-2");
    expect((await host.handle(click({ runId: "run-2" }))).error?.message).toContain("stopped");
  });

  it("can only be the web page the user is on", async () => {
    const { host, tabs } = await sharing();
    expect(await host.share(1, USER_WINDOW)).not.toBe("");
    tabs.get(DOCS)!.url = "chrome://settings/";
    expect(await host.share(DOCS, USER_WINDOW)).not.toBe("");
    expect(await host.sendShared("t1", 2)).toBeNull();
  });
});

describe("a chat asked for a draft", () => {
  it("gets no browser, nor do its delegates, until the user sends it something else", async () => {
    const { host, tabs, touched } = setup();
    await host.onThreads([shell("running"), shell("running", "run-1", "child", "t1")]);
    host.setDrafting("t1", true);
    for (const threadId of ["t1", "child"]) {
      const answer = await host.handle(open({ threadId: ThreadId.make(threadId) }));
      expect(answer.error?.message).toContain("draft only");
    }
    // A delegate the extension has not heard of yet could be the drafting chat's.
    expect((await host.handle(open({ threadId: ThreadId.make("new") }))).error).toBeDefined();
    expect([tabs.size, touched.size]).toEqual([1, 0]);
    host.setDrafting("t1", false);
    expect((await host.handle(open())).error).toBeUndefined();
  });
});
