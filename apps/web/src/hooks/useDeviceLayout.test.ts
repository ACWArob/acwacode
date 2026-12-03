import { describe, expect, it } from "vite-plus/test";

import { resolveDeviceLayout } from "./useDeviceLayout";

describe("resolveDeviceLayout", () => {
  it.each([
    ["narrow Mac window", false, true, true, 900, "desktop"],
    ["phone upright", true, true, true, 390, "phone"],
    ["phone sideways", true, false, true, 390, "phone"],
    ["iPad", true, false, true, 820, "tablet"],
    ["iPad in a slim split view", true, true, true, 820, "phone"],
    ["large iPad sideways", true, false, false, 1024, "desktop"],
  ] as const)("%s", (_name, touch, phoneWidth, tabletWidth, screenShortSide, expected) => {
    expect(resolveDeviceLayout({ touch, phoneWidth, tabletWidth, screenShortSide })).toBe(expected);
  });
});
