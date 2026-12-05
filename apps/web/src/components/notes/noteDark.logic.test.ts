import { NOTE_SHEET_AGENT_INK } from "@t3tools/shared/noteSheetCompose";
import { describe, expect, it } from "vite-plus/test";

import { HIGHLIGHTER_COLORS, NOTE_COLORS } from "./NoteSheet.logic";
import { darkInkColor, displayInkColor, PAPER_COLORS } from "./noteDark.logic";

const luminance = (color: string) => {
  const value = Number.parseInt(color.slice(1), 16);
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear((value >> 16) & 0xff) +
    0.7152 * linear((value >> 8) & 0xff) +
    0.0722 * linear(value & 0xff)
  );
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const DARK_PAGE = PAPER_COLORS.dark.page;

describe("dark paper ink", () => {
  it.each([...NOTE_COLORS, NOTE_SHEET_AGENT_INK])("%s stays readable on dark paper", (color) => {
    const mapped = darkInkColor(color);
    expect(mapped).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(mapped, DARK_PAGE)).toBeGreaterThanOrEqual(4.5);
  });

  it("turns near-black ink near-white and plain", () => {
    const mapped = darkInkColor("#111827");
    expect(luminance(mapped)).toBeGreaterThan(0.75);
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(mapped.slice(at, at + 2), 16));
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThan(24);
  });

  it.each<[color: string, kept: boolean]>([
    ["#2563eb", false],
    ["#dc2626", false],
    ["#16a34a", false],
    ["#ffffff", true],
    ["#facc15", false],
    ["#f8fafc", true],
  ])("never darkens %s (unchanged: %s)", (color, kept) => {
    const mapped = darkInkColor(color);
    expect(luminance(mapped)).toBeGreaterThanOrEqual(luminance(color) - 0.01);
    if (kept) expect(contrast(mapped, color)).toBeLessThan(1.1);
    else expect(luminance(mapped)).toBeGreaterThan(luminance(color));
  });

  it("keeps a colour's hue family", () => {
    const [r, g, b] = [1, 3, 5].map((at) =>
      Number.parseInt(darkInkColor("#dc2626").slice(at, at + 2), 16),
    );
    expect(r!).toBeGreaterThan(g!);
    expect(r!).toBeGreaterThan(b!);
  });

  it("maps for display only on dark paper and passes odd values through", () => {
    for (const color of [...NOTE_COLORS, ...HIGHLIGHTER_COLORS]) {
      expect(displayInkColor(color, false)).toBe(color);
      expect(displayInkColor(color, true)).toBe(darkInkColor(color));
    }
    expect(darkInkColor("red")).toBe("red");
  });
});
