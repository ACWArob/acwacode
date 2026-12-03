import { describe, expect, it } from "vite-plus/test";

import { resolvePhoneTab } from "./phoneTabBar.logic";

describe("resolvePhoneTab", () => {
  it.each([
    ["/chats", "chats"],
    ["/environment/thread", "chats"],
    ["/updates", "chats"],
    ["/settings/sections", "settings"],
    ["/settings/appearance", "settings"],
    ["/settings/projects", "projects"],
    ["/settings/scheduled-tasks", "tasks"],
  ] as const)("%s", (pathname, tab) => {
    expect(resolvePhoneTab(pathname)).toBe(tab);
  });
});
