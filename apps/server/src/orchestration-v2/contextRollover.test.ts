import { expect, it } from "vite-plus/test";
import { buildRolloverHistory, shouldRollOverContext } from "./contextRollover.ts";

it("rolls over near the measured context limit and ignores unknown windows", () => {
  expect(shouldRollOverContext({ usedTokens: 89_999, maxTokens: 100_000 })).toBe(false);
  expect(shouldRollOverContext({ usedTokens: 90_000, maxTokens: 100_000 })).toBe(true);
  expect(shouldRollOverContext({ usedTokens: 200_000 })).toBe(false);
  expect(shouldRollOverContext(null)).toBe(false);
});

it("does not reuse stale usage from the native session that just rolled over", () => {
  expect(shouldRollOverContext({ usedTokens: 384_000 }, { sameNativeSession: true })).toBe(true);
  expect(shouldRollOverContext({ usedTokens: 384_000 }, { sameNativeSession: false })).toBe(false);
  expect(shouldRollOverContext({ usedTokens: 1_200, maxTokens: 400_000 })).toBe(false);
});

it("lets native compaction run when it is configured to run before rollover", () => {
  expect(
    shouldRollOverContext(
      { usedTokens: 95_000, maxTokens: 100_000, autoCompactThreshold: 80_000 },
      { nativeCompaction: true },
    ),
  ).toBe(false);
  expect(
    shouldRollOverContext(
      { usedTokens: 384_000, maxTokens: 1_000_000, autoCompactThreshold: 980_000 },
      { nativeCompaction: true },
    ),
  ).toBe(true);
});

it("keeps complete earlier messages in the file and gives the fresh session only a short seed", () => {
  const earlierText = "old detail ".repeat(1000);
  const result = buildRolloverHistory("/project/.kotrai/history/chat-4.md", [
    { role: "user", text: earlierText },
    { role: "assistant", text: "The tests pass. Review the output." },
  ]);
  expect(result.transcript).toContain(earlierText);
  expect(result.seed).toContain("/project/.kotrai/history/chat-4.md");
  expect(result.seed).toContain("The tests pass.");
  expect(result.seed.length).toBeLessThan(1600);
});
