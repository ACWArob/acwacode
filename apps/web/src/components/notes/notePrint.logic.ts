import {
  CHEAT_SHEET_MIN_POINTS,
  LETTER_POINTS,
  NOTE_SHEET_LETTER_HEIGHT,
} from "@t3tools/shared/noteCheatSheet";

import {
  contentVerticalRange,
  layoutTextItem,
  type NotePage,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  textItemHeight,
} from "./NoteSheet.logic";
import type { MeasureText } from "@t3tools/shared/noteMath";

/** Subscripts and fraction parts may be smaller than body text, but not by much. */
const MIN_SCRIPT_POINTS = 5;

/**
 * The part of a page that goes on letter paper: the letter-shaped top when the content ends there,
 * else the whole page shrunk to fit.
 */
export function letterFrame(page: NotePage, measure: MeasureText) {
  const rects = page.items.map((item) => ({
    ...item,
    height: item.kind === "text" ? textItemHeight(item, measure) : item.height,
  }));
  const bottom = contentVerticalRange(page.strokes, rects, 0)?.bottom ?? 0;
  // An imported PDF page may reach the sheet's foot with nothing written there.
  const fits = !page.background && bottom <= NOTE_SHEET_LETTER_HEIGHT;
  const height = fits ? NOTE_SHEET_LETTER_HEIGHT : PAGE_HEIGHT;
  const pointsPerUnit = Math.min(LETTER_POINTS.width / PAGE_WIDTH, LETTER_POINTS.height / height);
  return { height, pointsPerUnit };
}

/** What would be hard to read once the page's typed text is printed at that size; null if nothing. */
export function printWarning(
  page: NotePage,
  pointsPerUnit: number,
  measure: MeasureText,
): string | null {
  let smallest = Infinity;
  let boxes = 0;
  for (const item of page.items) {
    if (item.kind !== "text") continue;
    const glyphs = layoutTextItem(item, measure).ops.flatMap((op) => {
      if (op.k !== "text") return [];
      const px = /([\d.]+)px/.exec(op.font)?.[1];
      return px ? [Number(px) * pointsPerUnit] : [];
    });
    const body = item.size * pointsPerUnit;
    const least = Math.min(body, ...glyphs);
    if (body >= CHEAT_SHEET_MIN_POINTS - 0.05 && least >= MIN_SCRIPT_POINTS) continue;
    boxes += 1;
    smallest = Math.min(smallest, least);
  }
  if (boxes === 0) return null;
  const where = boxes === 1 ? "1 text box prints" : `${boxes} text boxes print`;
  return `${where} as small as ${smallest.toFixed(1)} pt, which is hard to read.`;
}
