import { expect, it } from "vite-plus/test";
import { shouldRollOverContext } from "./contextRollover.ts";

it("rolls over near the measured context limit and ignores unknown windows", () => {
  expect(shouldRollOverContext({ usedTokens: 89_999, maxTokens: 100_000 })).toBe(false);
  expect(shouldRollOverContext({ usedTokens: 90_000, maxTokens: 100_000 })).toBe(true);
  expect(shouldRollOverContext({ usedTokens: 200_000 })).toBe(false);
  expect(shouldRollOverContext(null)).toBe(false);
});
