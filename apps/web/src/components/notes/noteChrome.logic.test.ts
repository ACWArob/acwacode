import { describe, expect, it } from "vite-plus/test";

import { isTwoFingerTap } from "./noteChrome.logic";

describe("isTwoFingerTap", () => {
  const touch = { startedAt: 1_000, moved: 2, crowded: false };
  it.each([
    ["a quick still tap", touch, 1_200, true],
    ["held too long", touch, 1_500, false],
    ["fingers moved, a pinch or scroll", { ...touch, moved: 40 }, 1_200, false],
    ["a third finger joined", { ...touch, crowded: true }, 1_200, false],
  ] as const)("%s", (_name, input, endedAt, expected) => {
    expect(isTwoFingerTap(input, endedAt)).toBe(expected);
  });
});
