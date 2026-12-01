import { describe, expect, it } from "vite-plus/test";

import {
  composeNotePage,
  NOTE_SHEET_AGENT_INK,
  NOTE_SHEET_PAGE_HEIGHT,
  NOTE_SHEET_PAGE_WIDTH,
  type NotePageJson,
  type NotePageSpec,
} from "./noteSheetCompose.ts";

const compose = (spec: NotePageSpec): NotePageJson[] => {
  const result = composeNotePage(spec, { idPrefix: "t" });
  if (!result.ok) throw new Error(result.problem);
  return result.pages;
};

const texts = (page: NotePageJson) => page.i.map((item) => item.text);

const pointsOf = (page: NotePageJson) =>
  page.s.flatMap((stroke) => {
    const points: Array<[number, number]> = [];
    for (let index = 0; index < stroke.d.length; index += 3) {
      points.push([stroke.d[index]!, stroke.d[index + 1]!]);
    }
    return points;
  });

describe("composeNotePage", () => {
  it("titles the page and keeps every item and stroke on the page in agent ink", () => {
    const [page, ...rest] = compose({
      title: "Problem 3",
      blocks: [{ type: "text", text: "Find the derivative of x^2." }],
    });
    expect(rest).toEqual([]);
    expect(page!.n).toBe("Problem 3");
    expect(texts(page!)).toEqual(["Problem 3", "Find the derivative of x^2."]);
    for (const item of page!.i) {
      expect(item).toMatchObject({ k: "t", c: NOTE_SHEET_AGENT_INK, a: "a" });
      expect(item.x + item.w).toBeLessThanOrEqual(NOTE_SHEET_PAGE_WIDTH);
    }
    for (const stroke of page!.s) {
      expect(stroke).toMatchObject({ t: "p", c: NOTE_SHEET_AGENT_INK });
      expect(stroke.d.length % 3).toBe(0);
    }
    for (const [x, y] of pointsOf(page!)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(NOTE_SHEET_PAGE_WIDTH);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(NOTE_SHEET_PAGE_HEIGHT);
    }
    expect(new Set(page!.i.map((item) => item.id)).size).toBe(page!.i.length);
  });

  it("wraps long text into one box sized for its estimated lines, keeping newlines", () => {
    const long = Array.from({ length: 120 }, (_, index) => `word${index}`).join(" ");
    const [page] = compose({
      title: "Wrap",
      blocks: [
        { type: "text", text: `${long}\nSecond paragraph.` },
        { type: "text", text: "After." },
      ],
    });
    const [, wrapped, after] = page!.i;
    expect(wrapped!.text.replaceAll("\n", " ")).toBe(`${long} Second paragraph.`);
    expect(wrapped!.text).toContain("\nSecond paragraph.");
    // At least the renderer's 1.3 line height per line the text needs, so boxes never overlap.
    const minLines = Math.ceil((long.length * 0.5 * wrapped!.z) / wrapped!.w) + 1;
    expect(after!.y - wrapped!.y).toBeGreaterThanOrEqual(minLines * wrapped!.z * 1.3);
  });

  it("numbers step blocks in order, beside the step text", () => {
    const [page] = compose({
      title: "Steps",
      blocks: [
        { type: "text", text: "Setup", style: "heading" },
        { type: "text", text: "Differentiate.", style: "step" },
        { type: "text", text: "A side remark.", style: "note" },
        { type: "text", text: "Simplify.", style: "step" },
      ],
    });
    expect(texts(page!)).toEqual([
      "Steps",
      "Setup",
      "1.",
      "Differentiate.",
      "A side remark.",
      "2.",
      "Simplify.",
    ]);
    const [number, step] = page!.i.slice(2, 4);
    expect(number!.y).toBe(step!.y);
    expect(number!.x).toBeLessThan(step!.x);
  });

  it("puts each math line in its own display-math box, more room for taller formulas", () => {
    const [page] = compose({
      title: "Math",
      blocks: [{ type: "math", lines: ["f(x) = x^2", "f'(x) = \\frac{d}{dx} x^2", "$= 2x$", "x"] }],
    });
    const [first, second, third, fourth] = page!.i.slice(1);
    expect(page!.i.slice(1).map((item) => item.text)).toEqual([
      "$$f(x) = x^2$$",
      "$$f'(x) = \\frac{d}{dx} x^2$$",
      "$$= 2x$$",
      "$$x$$",
    ]);
    expect(first!.x).toBe(second!.x);
    expect(third!.y - second!.y).toBeGreaterThan(second!.y - first!.y);
    expect(fourth!.y - third!.y).toBe(second!.y - first!.y);
  });

  it("estimates inline LaTeX by what it shows and gives tall formulas taller lines", () => {
    const heightOf = (text: string) => {
      const [page] = compose({
        title: "T",
        blocks: [
          { type: "text", text },
          { type: "text", text: "end" },
        ],
      });
      return page!.i[2]!.y - page!.i[1]!.y;
    };
    const plain = heightOf("Compare f(n) with n to the power log b of a.");
    expect(heightOf("Compare $f(n)$ with $n^{\\log_b a}$.")).toBe(plain);
    expect(heightOf("So $T(n) = \\frac{n}{2} + \\Theta(1)$.")).toBeGreaterThan(plain);
    // Tighter than the old 0.6em-per-character, 1.45-line estimate (7 lines here), never under
    // the renderer's 1.3 line height for the 6 lines a 0.5em average needs.
    const prose = Array.from({ length: 60 }, () => "abcde").join(" ");
    expect(heightOf(prose)).toBeLessThan(7 * 30 * 1.45 + 28);
    expect(heightOf(prose)).toBeGreaterThanOrEqual(6 * 30 * 1.3 + 28);
  });

  it("does not start a page just for trailing answer space, nor end one with a heading", () => {
    const filler = Array.from({ length: 18 }, (_, index) => ({
      type: "text" as const,
      text: `Line ${index}.`,
    }));
    const spaced = compose({ title: "Q", blocks: [...filler, { type: "space", height: "large" }] });
    expect(spaced).toHaveLength(1);
    const headed = compose({
      title: "Q",
      blocks: [
        ...filler,
        { type: "text", text: "Part B", style: "heading" },
        ...filler.slice(0, 3),
      ],
    });
    expect(headed).toHaveLength(2);
    expect(headed[1]!.i[1]!.text).toBe("Part B");
  });

  it("leaves blank room for a space block", () => {
    const [page] = compose({
      title: "Exam",
      blocks: [
        { type: "text", text: "Q1. Prove it." },
        { type: "space", height: "large" },
        { type: "text", text: "Q2. Solve it." },
      ],
    });
    const [, q1, q2] = page!.i;
    expect(q2!.y - q1!.y).toBeGreaterThan(700);
    expect(page!.s).toHaveLength(1);
  });

  it("overflows to continuation pages instead of running off the page", () => {
    const pages = compose({
      title: "Long",
      blocks: [
        { type: "space", height: "large" },
        { type: "text", text: "x ".repeat(1500).trim() },
      ],
    });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.slice(1).map((page) => page.n)).toEqual(pages.slice(1).map(() => "Long (cont.)"));
    const body = pages.flatMap((page) => page.i.slice(1).map((item) => item.text)).join(" ");
    expect(body).toBe("x ".repeat(1500).trim());
    for (const page of pages) {
      const last = page.i.at(-1)!;
      const lines = last.text.length / Math.floor(last.w / (last.z * 0.6));
      expect(last.y + Math.ceil(lines) * last.z * 1.3).toBeLessThanOrEqual(NOTE_SHEET_PAGE_HEIGHT);
    }
    const ids = pages.flatMap((page) => page.i.map((item) => item.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("draws a ruled grid for a table with one box per filled cell", () => {
    const [page] = compose({
      title: "Table",
      blocks: [
        {
          type: "table",
          rows: [
            ["x", "f(x)", ""],
            ["1", "1", "odd"],
          ],
        },
      ],
    });
    expect(texts(page!).slice(1)).toEqual(["x", "f(x)", "1", "1", "odd"]);
    // Title underline, 3 horizontal rules for 2 rows, 4 vertical rules for 3 columns.
    expect(page!.s).toHaveLength(1 + 3 + 4);
    const verticals = page!.s.slice(4);
    for (const stroke of verticals) expect(stroke.d[0]).toBe(stroke.d.at(-3));
  });

  it("draws diagram shapes as strokes in a box below the text, y up", () => {
    const [page] = compose({
      title: "Diagram",
      blocks: [
        {
          type: "diagram",
          shapes: [
            { type: "box", x: 0, y: 0, w: 20, h: 20, label: "A" },
            { type: "circle", cx: 50, cy: 50, r: 10 },
            { type: "arrow", from: [20, 10], to: [40, 50], label: "push" },
            { type: "line", from: [0, 100], to: [100, 100] },
            { type: "axes", xLabel: "t", yLabel: "v" },
            {
              type: "points",
              points: [
                [10, 10],
                [90, 90],
              ],
            },
          ],
        },
      ],
    });
    // underline, box, circle, arrow shaft + head, line, 2 axes x (shaft + head), 2 points.
    expect(page!.s).toHaveLength(1 + 1 + 1 + 2 + 1 + 4 + 2);
    const box = page!.s[1]!;
    expect(box.d.slice(0, 2)).toEqual(box.d.slice(-3, -1));
    const circle = page!.s[2]!;
    expect(circle.d.length / 3).toBeGreaterThanOrEqual(16);
    const [first, second] = page!.s.slice(-2).map((stroke) => stroke.d[1]!);
    expect(second!).toBeLessThan(first!);
    expect(texts(page!).slice(1)).toEqual(["A", "push", "t", "v"]);
  });

  it("returns a problem for empty or oversized specs", () => {
    const problem = (spec: NotePageSpec) => {
      const result = composeNotePage(spec);
      return result.ok ? null : result.problem;
    };
    expect(problem({ title: " ", blocks: [{ type: "text", text: "a" }] })).toMatch(/title/);
    expect(problem({ title: "T", blocks: [] })).toMatch(/blocks/);
    expect(
      problem({
        title: "T",
        blocks: Array.from({ length: 41 }, () => ({ type: "text", text: "a" })),
      }),
    ).toMatch(/at most 40 blocks/);
    expect(problem({ title: "T", blocks: [{ type: "text", text: "a".repeat(4001) }] })).toMatch(
      /4000 characters/,
    );
    expect(
      problem({
        title: "T",
        blocks: [{ type: "table", rows: [Array.from({ length: 9 }, () => "c")] }],
      }),
    ).toMatch(/8 columns/);
    expect(
      problem({
        title: "T",
        blocks: Array.from({ length: 26 }, (_, index) =>
          index % 2 === 0
            ? ({ type: "space", height: "large" } as const)
            : ({ type: "text", text: "Q" } as const),
        ),
      }),
    ).toMatch(/over 12 pages/);
  });
});
