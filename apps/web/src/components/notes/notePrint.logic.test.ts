import { composeCheatSheet, NOTE_SHEET_LETTER_HEIGHT } from "@t3tools/shared/noteCheatSheet";
import { describe, expect, it } from "vite-plus/test";

import { buildJpegPdf, pageOf, parseSheet, textItemHeight } from "./NoteSheet.logic";
import { approxMeasure } from "@t3tools/shared/noteMath";
import { letterFrame, printWarning } from "./notePrint.logic";

const pageWith = (size: number, y: number, text = "area $\\pi r^2$") =>
  pageOf([], {
    items: [
      { kind: "text", id: "t", x: 0, y, width: 600, text, size, color: "#111827", author: "agent" },
    ],
  });

describe("printing a note page on letter paper", () => {
  it("uses the letter-shaped top unless the content runs below it", () => {
    expect(letterFrame(pageWith(20, 100), approxMeasure)).toEqual({
      height: 1552,
      pointsPerUnit: 0.51,
    });
    const slide = pageOf([], { background: { kind: "pdf", path: "notes/a.pdf", page: 1 } });
    expect(letterFrame(slide, approxMeasure).height).toBe(1600);
    expect(letterFrame(pageWith(20, 1560), approxMeasure)).toEqual({
      height: 1600,
      pointsPerUnit: 0.495,
    });
  });

  it("warns about text that would print too small", () => {
    expect(printWarning(pageWith(14, 0), 0.51, approxMeasure)).toBeNull();
    expect(printWarning(pageWith(10, 0), 0.51, approxMeasure)).toMatch(/^1 text box prints/);
    expect(printWarning(pageWith(14, 0, "$e^{x^{y_i}}$"), 0.51, approxMeasure)).toContain("pt");
  });

  it("finds nothing too small on a composed cheat sheet", () => {
    const sheet = composeCheatSheet(
      {
        title: "Exam",
        sections: Array.from({ length: 8 }, (_, k) => ({
          heading: `Topic ${k}`,
          lines: Array.from({ length: 14 }, () => "Chain rule: $f(g(x))' = f'(g)g'$"),
        })),
      },
      { idPrefix: "t" },
    );
    if (!sheet.ok) throw new Error(sheet.problem);
    const page = parseSheet(JSON.stringify({ v: 1, current: 0, pages: [sheet.page] }))!.pages[0]!;
    const frame = letterFrame(page, approxMeasure);
    expect(frame.height).toBe(1552);
    expect(printWarning(page, frame.pointsPerUnit, approxMeasure)).toBeNull();
  });

  it("packs formulas without one box running into the next", () => {
    const lines = [
      "Product: $(fg)' = f'g + fg'$",
      "Quotient: $\\left(\\frac{f}{g}\\right)' = \\frac{f'g - fg'}{g^2}$",
      "$\\int u\\,dv = uv - \\int v\\,du$ and $\\sqrt{a^2 - x^2}$",
      "Independent events multiply: $P(A \\cap B) = P(A)P(B)$ and variances add for sums",
      "$$e^x = \\sum_{n=0}^{\\infty} \\frac{x^n}{n!}$$",
      "$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$",
      "$$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$$",
      "$$\\frac{\\frac{a}{b}}{\\frac{c}{d}}$$",
      "$$\\frac{a}{b} = \\frac{c}{d}$$",
      "$$a^2+b^2=c^2$$",
      "$$\\begin{pmatrix} a & b \\\\ c & d \\\\ e & f \\end{pmatrix}$$",
      "$$\\begin{cases} x & x>0 \\\\ -x & x \\le 0 \\end{cases}$$",
    ];
    for (const columns of [2, 3]) {
      const sheet = composeCheatSheet(
        {
          title: "Exam",
          columns,
          sections: lines.map((line, k) => ({ heading: `Topic ${k}`, lines: [line, line] })),
        },
        { idPrefix: "t" },
      );
      if (!sheet.ok) throw new Error(sheet.problem);
      const bottoms = new Map<number, number>();
      for (const item of sheet.page.i) {
        // Boxes arrive in reading order, so each must start below the last one in its column.
        expect(item.y).toBeGreaterThanOrEqual((bottoms.get(item.x) ?? 0) - 1);
        const bottom = item.y + textItemHeight({ text: item.text, width: item.w, size: item.z });
        bottoms.set(item.x, bottom);
        if (item.y > 100) expect(bottom).toBeLessThanOrEqual(NOTE_SHEET_LETTER_HEIGHT);
      }
    }
  });

  it("puts the image on letter paper", () => {
    const pdf = new TextDecoder("latin1").decode(
      buildJpegPdf([{ jpeg: new Uint8Array([1]), width: 1200, height: 1600 }], {
        width: 612,
        height: 792,
      }),
    );
    expect(pdf).toContain("/MediaBox [0 0 612.00 792.00]");
    expect(pdf).toContain("q 594.00 0 0 792.00 9 0 cm /Im0 Do Q");
  });
});
