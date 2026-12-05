import { describe, expect, it } from "vite-plus/test";

import manifest from "../public/manifest.json" with { type: "json" };
import { downloadRules, laneRules } from "./rules.ts";

describe("guardrails", () => {
  it("asks Chrome for nothing that reaches cookies, passwords, history or downloads", () => {
    // Adding a permission is a decision about what agents could reach; update this with care.
    expect(manifest.permissions.toSorted()).toEqual([
      "alarms",
      "contextMenus",
      "debugger",
      "declarativeNetRequestWithHostAccess",
      "notifications",
      "scripting",
      "sidePanel",
      "storage",
    ]);
    expect(manifest).not.toHaveProperty("optional_permissions");
  });

  it("blocks downloads in the agents' tabs only", () => {
    const rules = downloadRules([4, 5]);
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      expect(rule.condition.tabIds).toEqual([4, 5]);
      expect(rule.action.type).toBe("redirect");
    }
  });

  it("keeps an agent tab's requests off other lanes' sites", () => {
    const rules = laneRules(
      4,
      [{ lane: "Shop", owns: ["example.com", "localhost:8123/form-b", "shop.test/Cart"] }],
      100,
    );
    expect(rules.map((rule) => [rule.id, rule.condition.urlFilter])).toEqual([
      [100, "||example.com^"],
      [101, "||localhost:8123/form-b^"],
      [102, "||127.0.0.1:8123/form-b^"],
      [103, "||shop.test*/cart^"],
    ]);
    expect(rules.every((rule) => rule.action.type === "block")).toBe(true);
    expect(rules.every((rule) => rule.condition.tabIds?.join() === "4")).toBe(true);
  });
});
