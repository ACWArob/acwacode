import { describe, expect, it } from "vite-plus/test";

import { composeCheatSheet, NOTE_SHEET_LETTER_HEIGHT } from "./noteCheatSheet.ts";

const section = (k: number, lines: number) => ({
  heading: `Topic ${k}`,
  lines: Array.from({ length: lines }, (_, j) => `Rule ${j}: $a^2 + b^2 = c^2$ for right angles`),
});
const compose = (sections: ReadonlyArray<ReturnType<typeof section>>, columns?: number) =>
  composeCheatSheet({ title: "Exam", sections, columns }, { idPrefix: "t" });

describe("composeCheatSheet", () => {
  it("uses larger type for little content and 7 pt at the densest, inside one letter page", () => {
    const small = compose([section(1, 4)]);
    expect(small).toMatchObject({ ok: true, points: 11 });
    const dense = compose(Array.from({ length: 10 }, (_, k) => section(k, 12)));
    expect(dense.ok).toBe(true);
    if (!dense.ok) return;
    expect(dense.points).toBeLessThan(11);
    expect(dense.points).toBeGreaterThanOrEqual(7);
    // 7 pt on letter paper is 13.7 page units.
    expect(Math.min(...dense.page.i.map((item) => item.z))).toBeGreaterThanOrEqual(13.7);
    for (const item of dense.page.i) {
      expect(item.y).toBeLessThan(NOTE_SHEET_LETTER_HEIGHT);
      expect(item.x + item.w).toBeLessThanOrEqual(1200);
    }
  });

  it("refuses to shrink below the floor and says how much to cut", () => {
    const result = compose(Array.from({ length: 30 }, (_, k) => section(k, 20)));
    expect(result).toMatchObject({ ok: false, problem: expect.stringMatching(/Cut about \d+%/) });
  });

  it.each([
    ["inline math in either notation", `\\(${"a_1+".repeat(40)}a\\)`],
    ["function names", "$\\arcsin x+\\arccos x+\\arctan x+\\sinh x+\\cosh x+\\tanh x$"],
    ["math the sheet cannot typeset", "$\\boxed{x}$"],
  ])("rejects a line that would run off its column: %s", (_name, line) => {
    expect(compose([{ heading: "H", lines: [line] }], 3)).toMatchObject({ ok: false });
  });

  it("rejects a formula too wide to print and warns about nested scripts", () => {
    const wide = `$$${"x+".repeat(120)}x$$`;
    expect(compose([{ heading: "Wide", lines: [wide] }], 3)).toMatchObject({
      ok: false,
      problem: expect.stringContaining("too wide"),
    });
    const nested = compose([{ heading: "N", lines: ["$e^{x_i}$"] }]);
    expect(nested).toMatchObject({ ok: true, warnings: [expect.stringContaining("pt")] });
  });
});
