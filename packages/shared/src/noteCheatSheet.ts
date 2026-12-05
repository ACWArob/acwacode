/**
 * Packs an exam cheat sheet into the top of one note sheet page that has US letter's shape, in
 * columns, with the largest type that fits and never below 7 pt on paper.
 */
import {
  approxMeasure,
  layoutRichText,
  type MeasureText,
  parseMath,
  type ProseStyle,
  splitMathSegments,
  typesetMath,
} from "./noteMath.ts";
import {
  NOTE_SHEET_MAX_PAGE_ITEMS,
  NOTE_SHEET_PAGE_WIDTH,
  type NotePageJson,
} from "./noteSheetCompose.ts";

export const LETTER_POINTS = { width: 612, height: 792 } as const;
/** How much of the 1200 x 1600 page prints onto letter paper edge to edge. */
export const NOTE_SHEET_LETTER_HEIGHT = Math.floor(
  (NOTE_SHEET_PAGE_WIDTH * LETTER_POINTS.height) / LETTER_POINTS.width,
);
export const CHEAT_SHEET_MIN_POINTS = 7;

const UNITS_PER_POINT = NOTE_SHEET_PAGE_WIDTH / LETTER_POINTS.width;
const SIZES = [11, 10, 9, 8.5, 8, 7.5, CHEAT_SHEET_MIN_POINTS];
const COLUMNS = [2, 3];
const MARGIN = 36;
const GUTTER = 28;
const TITLE_SCALE = 1.35;
const HEADING_SCALE = 1.1;
const SECTION_GAP = 0.6;
// The renderer sets math at 1.15x and scripts of scripts, or scripts in a fraction, at half that.
const MATH_SCALE = 1.15;
const SMALLEST_MATH = MATH_SCALE * 0.5;
// Estimated widths run a little wide, so real fonts never wrap or reach further than planned.
const measure: MeasureText = (text, font) => approxMeasure(text, font) * 1.06;
// The web sheet's text boxes: its sans font and line height.
const PROSE: ProseStyle = { font: (size) => `${size}px sans-serif`, lineHeight: 1.3 };
const MAX_SECTIONS = 60;
const MAX_LINES = 80;
const MAX_LINE = 300;
const MAX_TITLE = 200;
const MAX_ITEM_TEXT = 4_000;
const NESTED_SCRIPT = /[\^_]\{[^{}]*[\^_]|\\[dt]?frac\{[^{}]*[\^_]/;
const BODY_COLOR = "#111827";
const HEADING_COLOR = "#2563eb";

export interface CheatSheetSpec {
  readonly title: string;
  readonly sections: ReadonlyArray<{
    readonly heading: string;
    readonly lines: ReadonlyArray<string>;
  }>;
  readonly columns?: number | undefined;
}

type CheatSheetResult =
  | {
      readonly ok: true;
      readonly page: NotePageJson;
      readonly points: number;
      readonly columns: number;
      /** Share of the page's columns the text takes, 0 to 1. */
      readonly filled: number;
      readonly warnings: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly problem: string };

function specProblem(spec: CheatSheetSpec): string | null {
  if (spec.title.trim() === "" || spec.title.length > MAX_TITLE) {
    return `title must be 1-${MAX_TITLE} characters.`;
  }
  if (spec.sections.length === 0 || spec.sections.length > MAX_SECTIONS) {
    return `Use 1-${MAX_SECTIONS} sections.`;
  }
  if (spec.columns !== undefined && ![1, 2, 3, 4].includes(spec.columns)) {
    return "columns must be 1-4.";
  }
  for (const [index, section] of spec.sections.entries()) {
    const at = `sections[${index}]`;
    if (section.lines.length === 0 || section.lines.length > MAX_LINES) {
      return `${at} needs 1-${MAX_LINES} lines.`;
    }
    if ([section.heading, ...section.lines].some((line) => line.length > MAX_LINE)) {
      return `${at} has a line over ${MAX_LINE} characters; split it.`;
    }
  }
  return null;
}

/** A text box's height as the sheet will draw it, and how far right its widest part reaches. */
function measureText(text: string, width: number, size: number) {
  const layout = layoutRichText(text, width, size, measure, PROSE);
  let reach = 0;
  for (const op of layout.ops) {
    if (op.k === "text") reach = Math.max(reach, op.x + measure(op.text, op.font));
    else if (op.k === "rule") reach = Math.max(reach, op.x + op.w);
    else for (let at = 0; at < op.pts.length; at += 2) reach = Math.max(reach, op.pts[at]!);
  }
  return { height: layout.height, reach };
}

/** Why a line cannot be printed legibly in a column of `width` at `size`, or null. */
function lineProblem(line: string, width: number, size: number): string | null {
  for (const segment of splitMathSegments(line)) {
    if (segment.kind !== "math") continue;
    // Math the sheet cannot typeset would print as its LaTeX source.
    if (parseMath(segment.tex) === null) return `cannot typeset ${segment.source}`;
    if (!segment.display) continue;
    // Display math is shrunk to its column, so too wide a formula prints below the floor.
    const { box } = typesetMath(segment.tex, segment.source, size * MATH_SCALE, true, measure);
    const printed = (size / UNITS_PER_POINT) * Math.min(1, width / Math.max(1, box.w));
    if (printed < CHEAT_SHEET_MIN_POINTS - 0.01) return `too wide for a column: ${segment.source}`;
  }
  // Inline math never wraps, so a long one would run into the next column.
  return measureText(line, width, size).reach > width + 1 ? `too wide for a column: ${line}` : null;
}

function layOut(spec: CheatSheetSpec, points: number, columns: number, idPrefix: string) {
  const size = points * UNITS_PER_POINT;
  const fullWidth = NOTE_SHEET_PAGE_WIDTH - 2 * MARGIN;
  const width = (fullWidth - (columns - 1) * GUTTER) / columns;
  const items: NotePageJson["i"] = [];
  const add = (x: number, y: number, w: number, text: string, z: number, c: string) => {
    const id = `${idPrefix}-${items.length}`;
    const round = (value: number) => Math.round(value * 10) / 10;
    items.push({ k: "t", id, x: round(x), y: round(y), w: round(w), text, z: round(z), c, a: "a" });
  };

  const titleSize = size * TITLE_SCALE;
  add(MARGIN, MARGIN, fullWidth, spec.title, titleSize, BODY_COLOR);
  const title = measureText(spec.title, fullWidth, titleSize);
  const top = MARGIN + title.height + size * SECTION_GAP;
  const bottom = NOTE_SHEET_LETTER_HEIGHT - MARGIN;

  let column = 0;
  let y = top;
  let used = 0;
  let unprintable: string | null = lineProblem(spec.title, fullWidth, titleSize);
  const x = () => MARGIN + column * (width + GUTTER);
  const nextColumn = () => {
    column += 1;
    y = top;
  };
  for (const section of spec.sections) {
    const headingSize = size * HEADING_SCALE;
    const heading = measureText(section.heading, width, headingSize).height;
    unprintable ??= lineProblem(section.heading, width, headingSize);
    const measured = section.lines.map((line) => ({
      line,
      height: measureText(line, width, size).height,
    }));
    // A heading stays with its first line.
    if (y > top && y + heading + measured[0]!.height > bottom) nextColumn();
    if (section.heading.trim() !== "") {
      add(x(), y, width, section.heading, headingSize, HEADING_COLOR);
      y += heading;
      used += heading;
    }
    let chunk: string[] = [];
    let chunkTop = y;
    const flush = () => {
      if (chunk.length > 0) add(x(), chunkTop, width, chunk.join("\n"), size, BODY_COLOR);
      chunk = [];
    };
    for (const entry of measured) {
      unprintable ??= lineProblem(entry.line, width, size);
      const long = chunk.join("\n").length + entry.line.length + 1 > MAX_ITEM_TEXT;
      if (y > top && y + entry.height > bottom) {
        flush();
        nextColumn();
        chunkTop = y;
      } else if (long) {
        flush();
        chunkTop = y;
      }
      chunk.push(entry.line);
      y += entry.height;
      used += entry.height;
    }
    flush();
    y += size * SECTION_GAP;
    used += size * SECTION_GAP;
  }
  const capacity = columns * (bottom - top);
  return {
    items,
    unprintable,
    fits: column < columns && y - size * SECTION_GAP <= bottom,
    filled: used / capacity,
  };
}

/** The densest readable layout of the spec on one letter page, or why there is none. */
export function composeCheatSheet(
  spec: CheatSheetSpec,
  options: { readonly idPrefix: string },
): CheatSheetResult {
  const problem = specProblem(spec);
  if (problem !== null) return { ok: false, problem };
  const columnChoices = spec.columns === undefined ? COLUMNS : [spec.columns];
  let over = Infinity;
  let unprintable: string | null = null;
  for (const points of SIZES) {
    for (const columns of columnChoices) {
      const laid = layOut(spec, points, columns, options.idPrefix);
      if (!laid.fits || laid.unprintable !== null) {
        if (points === CHEAT_SHEET_MIN_POINTS) {
          if (laid.unprintable !== null) unprintable ??= laid.unprintable;
          else over = Math.min(over, laid.filled);
        }
        continue;
      }
      if (laid.items.length > NOTE_SHEET_MAX_PAGE_ITEMS) {
        return { ok: false, problem: "Too many sections for one page; merge some." };
      }
      const warnings = spec.sections.some((section) =>
        section.lines.some((line) => NESTED_SCRIPT.test(line)),
      )
        ? [
            `Nested scripts, and scripts inside fractions, print at about ${(points * SMALLEST_MATH).toFixed(1)} pt.`,
          ]
        : [];
      const page = { s: [], i: laid.items, n: spec.title };
      return { ok: true, page, points, columns, filled: Math.min(1, laid.filled), warnings };
    }
  }
  if (over !== Infinity) {
    const cut = Math.max(5, Math.ceil((1 - 0.95 / Math.max(over, 1)) * 100));
    return {
      ok: false,
      problem: `Over one page even at ${CHEAT_SHEET_MIN_POINTS} pt. Cut about ${cut}%, or join short lines.`,
    };
  }
  return {
    ok: false,
    problem: `At ${CHEAT_SHEET_MIN_POINTS} pt a line is ${unprintable}. Split or rewrite it, or use fewer columns.`,
  };
}
