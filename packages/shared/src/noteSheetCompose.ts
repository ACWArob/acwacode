/**
 * Lays out an agent-written page in the web note sheet's stored format (1200 x 1600). Text may
 * hold LaTeX (`$…$`, or `$$…$$` for a whole item) that the sheet typesets; heights are estimated
 * without a DOM, so they run a little larger than the renderer's.
 */

export const NOTE_SHEET_PAGE_WIDTH = 1200;
export const NOTE_SHEET_PAGE_HEIGHT = 1600;
export const NOTE_SHEET_STORAGE_VERSION = 1;
export const NOTE_SHEET_MAX_PAGES = 200;
/** The web sheet refuses to load a stored document longer than this. */
export const NOTE_SHEET_MAX_STORED_CHARS = 1_500_000;
export const NOTE_SHEET_AGENT_INK = "#7c3aed";

const NOTE_COMPOSE_MAX_BLOCKS = 40;
const NOTE_COMPOSE_MAX_TEXT = 4_000;
const NOTE_COMPOSE_MAX_TITLE = 200;
const NOTE_COMPOSE_MAX_LINES = 40;
const NOTE_COMPOSE_MAX_LINE = 200;
const NOTE_COMPOSE_MAX_ROWS = 30;
const NOTE_COMPOSE_MAX_COLUMNS = 8;
const NOTE_COMPOSE_MAX_CELL = 200;
const NOTE_COMPOSE_MAX_SHAPES = 40;
const NOTE_COMPOSE_MAX_POINTS = 200;
const NOTE_COMPOSE_MAX_LABEL = 80;
const NOTE_COMPOSE_MAX_OUTPUT_PAGES = 12;
export const NOTE_SHEET_MAX_PAGE_ITEMS = 200;

type NoteTextStyle = "heading" | "body" | "step" | "note";
type NoteSpaceHeight = "small" | "medium" | "large";
type NotePoint = readonly [x: number, y: number];
// A plain number array, not a tuple: Gemini rejects tool schemas whose arrays have no `items`.
type SpecPoint = ReadonlyArray<number>;
const isPair = (point: SpecPoint) => point.length === 2;
const px = (point: SpecPoint) => point[0] ?? 0;
const py = (point: SpecPoint) => point[1] ?? 0;

type NoteDiagramShape =
  | {
      readonly type: "box";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly label?: string | undefined;
    }
  | {
      readonly type: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly label?: string | undefined;
    }
  | {
      readonly type: "arrow";
      readonly from: SpecPoint;
      readonly to: SpecPoint;
      readonly label?: string | undefined;
    }
  | { readonly type: "line"; readonly from: SpecPoint; readonly to: SpecPoint }
  | {
      readonly type: "axes";
      readonly xLabel?: string | undefined;
      readonly yLabel?: string | undefined;
    }
  | { readonly type: "points"; readonly points: ReadonlyArray<SpecPoint> };

type NoteBlock =
  | { readonly type: "text"; readonly text: string; readonly style?: NoteTextStyle | undefined }
  | { readonly type: "math"; readonly lines: ReadonlyArray<string> }
  | { readonly type: "space"; readonly height: NoteSpaceHeight }
  | { readonly type: "table"; readonly rows: ReadonlyArray<ReadonlyArray<string>> }
  | { readonly type: "diagram"; readonly shapes: ReadonlyArray<NoteDiagramShape> };

export interface NotePageSpec {
  readonly title: string;
  readonly blocks: ReadonlyArray<NoteBlock>;
}

interface NoteStrokeJson {
  readonly t: "p";
  readonly c: string;
  readonly w: number;
  readonly d: number[];
}

interface NoteTextItemJson {
  readonly k: "t";
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly text: string;
  readonly z: number;
  readonly c: string;
  readonly a: "a";
}

export interface NotePageJson {
  readonly s: NoteStrokeJson[];
  readonly i: NoteTextItemJson[];
  readonly n: string;
}

type ComposeNotePageResult =
  | { readonly ok: true; readonly pages: NotePageJson[] }
  | { readonly ok: false; readonly problem: string };

const MARGIN_X = 90;
const TOP = 80;
const BOTTOM = NOTE_SHEET_PAGE_HEIGHT - 80;
const CONTENT_WIDTH = NOTE_SHEET_PAGE_WIDTH - 2 * MARGIN_X;
const BLOCK_GAP = 28;
// The renderer uses 1.3 and a sans font averaging about 0.5em; both estimates leave some room.
const LINE_HEIGHT = 1.36;
const CHAR_WIDTH = 0.55;
// Typeset math is set at 1.15x and spaced around operators, so its glyphs count wider.
const MATH_CHAR_WIDTH = 0.75;
/** A line holding an inline fraction, root, binomial or stacked scripts is this much taller. */
const TALL_INLINE_LINE = 1.55;
const STROKE_WIDTH = 3;
const PRESSURE = 0.5;
const SEGMENT = 24;

const FONT = { title: 48, heading: 40, body: 30, step: 30, note: 26, math: 30, cell: 26 } as const;
const SPACE_HEIGHT: Record<NoteSpaceHeight, number> = { small: 220, medium: 440, large: 760 };
const STEP_INDENT = 56;
const MATH_INDENT = 32;
const NOTE_INDENT = 28;
const CELL_PAD = 12;
const DIAGRAM_HEIGHT = 600;
const POINT_RADIUS = 6;
const ARROW_HEAD = 22;

const round = (value: number) => Math.round(value * 10) / 10;
const lineHeight = (size: number) => size * LINE_HEIGHT;

const TALL_MATH = /\\(?:[dt]?frac|[dt]?binom|sqrt|begin|over(?:set|line)|underset|stackrel)/;
const BIG_OPERATOR = /\\(?:sum|prod|int|iint|oint|lim|max|min|bigcup|bigcap)(?![A-Za-z])/;

/** Glyphs a LaTeX expression shows: commands count as one symbol, structure counts as none. */
function visibleMathLength(tex: string): number {
  return tex
    .replace(
      /\\(?:left|right|big|Big|bigg|Bigg|displaystyle|textstyle|limits|nolimits|begin\{[^}]*\}|end\{[^}]*\}|[dt]?frac|[dt]?binom|sqrt|mathrm|mathbf|mathbb|mathcal|operatorname)/g,
      "",
    )
    .replace(/\\(?:text|mbox)\{([^}]*)\}/g, "$1")
    .replace(/\\(?:quad|qquad)/g, "  ")
    .replace(/\\[a-zA-Z]+/g, "x")
    .replace(/\\./g, "")
    .replace(/[{}^_$&]/g, "").length;
}

/** Estimated width of a word that may hold inline math, in units of the font size. */
function wordWidth(word: string): number {
  if (!word.includes("$")) return word.length * CHAR_WIDTH;
  let width = 0;
  word.split("$").forEach((part, index) => {
    width += index % 2 === 1 ? visibleMathLength(part) * MATH_CHAR_WIDTH : part.length * CHAR_WIDTH;
  });
  return width;
}

const textWidth = (text: string, size: number) => wordWidth(text) * size;

/** Splits a paragraph at spaces outside `$…$`, so an inline formula is never split. */
function words(paragraph: string): string[] {
  const out: string[] = [];
  let word = "";
  let inMath = false;
  for (let index = 0; index < paragraph.length; index++) {
    const char = paragraph[index]!;
    if (char === "$" && paragraph[index - 1] !== "\\") inMath = !inMath;
    if (char === " " && !inMath) {
      if (word !== "") out.push(word);
      word = "";
      continue;
    }
    word += char;
  }
  if (word !== "") out.push(word);
  return out;
}

const isTallLine = (text: string) =>
  text.includes("$") && (TALL_MATH.test(text) || BIG_OPERATOR.test(text));

interface WrappedLine {
  readonly text: string;
  readonly breakAfter: boolean;
  readonly height: number;
}

/** Estimated lines, each with its height and whether a paragraph (hard newline) ends after it. */
function wrapLines(text: string, width: number, size: number): WrappedLine[] {
  const max = width / size;
  const lines: WrappedLine[] = [];
  const perLine = lineHeight(size);
  for (const paragraph of text.split("\n")) {
    let line = "";
    let lineWidth = 0;
    const push = (breakAfter: boolean) => {
      lines.push({
        text: line,
        breakAfter,
        height: isTallLine(line) ? perLine * TALL_INLINE_LINE : perLine,
      });
      line = "";
      lineWidth = 0;
    };
    for (const word of words(paragraph)) {
      const w = wordWidth(word);
      if (line !== "" && lineWidth + CHAR_WIDTH + w <= max) {
        line = `${line} ${word}`;
        lineWidth += CHAR_WIDTH + w;
        continue;
      }
      if (line !== "") push(false);
      let rest = word;
      // Only prose breaks inside a word; a formula overflows its line instead.
      if (!rest.includes("$")) {
        const chars = Math.max(1, Math.floor(max / CHAR_WIDTH));
        while (rest.length > chars) {
          line = rest.slice(0, chars);
          push(false);
          rest = rest.slice(chars);
        }
      }
      line = rest;
      lineWidth = wordWidth(rest);
    }
    push(true);
  }
  return lines;
}

const linesHeight = (lines: ReadonlyArray<WrappedLine>) =>
  lines.reduce((sum, line) => sum + line.height, 0);

const joinLines = (lines: ReadonlyArray<WrappedLine>) =>
  lines
    .map((line, index) =>
      index === lines.length - 1 ? line.text : `${line.text}${line.breakAfter ? "\n" : " "}`,
    )
    .join("");

/** Estimated height of one display formula, by its tallest construct. */
function mathLineHeight(tex: string, size: number): number {
  const rows = (tex.match(/\\\\/g)?.length ?? 0) + 1;
  let factor = 2;
  if (/\\(?:sqrt|overline|hat|vec|bar)|\^\{[^}]*[_^]/.test(tex)) factor = 2.3;
  if (/\\[dt]?(?:frac|binom)/.test(tex)) {
    const nested = /\\[dt]?frac\{[^}]*\\[dt]?frac/.test(tex) ? 1.4 : 0;
    factor = Math.max(factor, 3.3 + nested);
  }
  if (BIG_OPERATOR.test(tex) && /[_^]/.test(tex)) factor = Math.max(factor, 4.4);
  if (rows > 1) factor = Math.max(factor, 1.2 + rows * 1.55);
  return factor * size;
}

function polyline(points: ReadonlyArray<NotePoint>): NoteStrokeJson {
  const d: number[] = [];
  const add = (x: number, y: number) => d.push(round(x), round(y), PRESSURE);
  points.forEach(([x, y], index) => {
    const previous = points[index - 1];
    if (previous !== undefined) {
      // Freehand renderers smooth sparse points into curves, so straight runs get extra points.
      const steps = Math.floor(Math.hypot(x - previous[0], y - previous[1]) / SEGMENT);
      for (let step = 1; step < steps; step++) {
        const t = step / steps;
        add(previous[0] + (x - previous[0]) * t, previous[1] + (y - previous[1]) * t);
      }
    }
    add(x, y);
  });
  return { t: "p", c: NOTE_SHEET_AGENT_INK, w: STROKE_WIDTH, d };
}

function circlePoints(cx: number, cy: number, r: number): NotePoint[] {
  const count = Math.max(16, Math.min(72, Math.ceil((2 * Math.PI * r) / 14)));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = (index / count) * 2 * Math.PI;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)] as const;
  });
}

function arrowStrokes(from: NotePoint, to: NotePoint): NoteStrokeJson[] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const head = (offset: number): NotePoint => [
    to[0] - ARROW_HEAD * Math.cos(angle + offset),
    to[1] - ARROW_HEAD * Math.sin(angle + offset),
  ];
  return [polyline([from, to]), polyline([head(Math.PI / 7), to, head(-Math.PI / 7)])];
}

const clampUnit = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;

function specProblem(spec: NotePageSpec): string | null {
  if (spec.title.trim() === "") return "title is empty.";
  if (spec.title.length > NOTE_COMPOSE_MAX_TITLE) {
    return `title is over ${NOTE_COMPOSE_MAX_TITLE} characters.`;
  }
  if (spec.blocks.length === 0) return "blocks is empty.";
  if (spec.blocks.length > NOTE_COMPOSE_MAX_BLOCKS) {
    return `Use at most ${NOTE_COMPOSE_MAX_BLOCKS} blocks; split the content over more calls.`;
  }
  const labelTooLong = (label: string | undefined) =>
    label !== undefined && label.length > NOTE_COMPOSE_MAX_LABEL;
  for (const [index, block] of spec.blocks.entries()) {
    const at = `blocks[${index}]`;
    switch (block.type) {
      case "text":
        if (block.text.trim() === "") return `${at}.text is empty.`;
        if (block.text.length > NOTE_COMPOSE_MAX_TEXT) {
          return `${at}.text is over ${NOTE_COMPOSE_MAX_TEXT} characters; split it into blocks.`;
        }
        break;
      case "math":
        if (block.lines.length === 0) return `${at}.lines is empty.`;
        if (block.lines.length > NOTE_COMPOSE_MAX_LINES) {
          return `${at} has over ${NOTE_COMPOSE_MAX_LINES} lines.`;
        }
        if (block.lines.some((line) => line.length > NOTE_COMPOSE_MAX_LINE)) {
          return `${at} has a line over ${NOTE_COMPOSE_MAX_LINE} characters.`;
        }
        break;
      case "space":
        break;
      case "table": {
        if (block.rows.length === 0 || block.rows.every((row) => row.length === 0)) {
          return `${at}.rows is empty.`;
        }
        if (block.rows.length > NOTE_COMPOSE_MAX_ROWS) {
          return `${at} has over ${NOTE_COMPOSE_MAX_ROWS} rows.`;
        }
        if (block.rows.some((row) => row.length > NOTE_COMPOSE_MAX_COLUMNS)) {
          return `${at} has a row over ${NOTE_COMPOSE_MAX_COLUMNS} columns.`;
        }
        if (block.rows.some((row) => row.some((cell) => cell.length > NOTE_COMPOSE_MAX_CELL))) {
          return `${at} has a cell over ${NOTE_COMPOSE_MAX_CELL} characters.`;
        }
        break;
      }
      case "diagram":
        if (block.shapes.length === 0) return `${at}.shapes is empty.`;
        if (block.shapes.length > NOTE_COMPOSE_MAX_SHAPES) {
          return `${at} has over ${NOTE_COMPOSE_MAX_SHAPES} shapes.`;
        }
        for (const shape of block.shapes) {
          if (shape.type === "points" && shape.points.length > NOTE_COMPOSE_MAX_POINTS) {
            return `${at} has a points shape over ${NOTE_COMPOSE_MAX_POINTS} points.`;
          }
          const pairs =
            shape.type === "points"
              ? shape.points
              : shape.type === "arrow" || shape.type === "line"
                ? [shape.from, shape.to]
                : [];
          if (!pairs.every(isPair)) return `${at} has a point that is not [x, y].`;
          const labels =
            shape.type === "axes"
              ? [shape.xLabel, shape.yLabel]
              : "label" in shape
                ? [shape.label]
                : [];
          if (labels.some(labelTooLong)) {
            return `${at} has a label over ${NOTE_COMPOSE_MAX_LABEL} characters.`;
          }
        }
        break;
    }
  }
  return null;
}

/**
 * Lays out the spec as one page, or several titled "(cont.)" when it overflows. `idPrefix` keeps
 * text item ids unique across calls that add to the same sheet.
 */
export function composeNotePage(
  spec: NotePageSpec,
  options: { readonly idPrefix?: string } = {},
): ComposeNotePageResult {
  const problem = specProblem(spec);
  if (problem !== null) return { ok: false, problem };

  const title = spec.title.trim();
  const idPrefix = options.idPrefix ?? "a";
  const pages: NotePageJson[] = [];
  let page: NotePageJson = { s: [], i: [], n: title };
  let y = 0;
  let contentTop = 0;
  let itemCount = 0;
  let stepNumber = 0;

  const text = (x: number, top: number, w: number, value: string, size: number) => {
    // The web sheet drops blank text items, so a chunk of empty lines is only spacing.
    if (value.trim() === "") return;
    page.i.push({
      k: "t",
      id: `${idPrefix}-${itemCount++}`,
      x: round(x),
      y: round(top),
      w: round(w),
      text: value,
      z: size,
      c: NOTE_SHEET_AGENT_INK,
      a: "a",
    });
  };

  const startPage = () => {
    const name = pages.length === 0 ? title : `${title} (cont.)`;
    page = { s: [], i: [], n: name };
    pages.push(page);
    const lines = wrapLines(name, CONTENT_WIDTH, FONT.title);
    text(MARGIN_X, TOP, CONTENT_WIDTH, joinLines(lines), FONT.title);
    const underline = TOP + linesHeight(lines) + 6;
    page.s.push(
      polyline([
        [MARGIN_X, underline],
        [MARGIN_X + CONTENT_WIDTH, underline],
      ]),
    );
    y = underline + BLOCK_GAP + 8;
    contentTop = y;
  };
  startPage();

  const remaining = () => BOTTOM - y;
  const isFresh = () => y <= contentTop;
  /** Moves to a new page unless `height` fits here or the page is still empty. */
  const ensure = (height: number) => {
    if (height > remaining() && !isFresh()) startPage();
  };

  /** Places wrapped text, splitting it across pages by line. */
  const flow = (value: string, x: number, width: number, size: number, onFirst?: () => void) => {
    let lines = wrapLines(value, width, size);
    ensure(linesHeight(lines.slice(0, 2)));
    let first = true;
    while (lines.length > 0) {
      let fit = 0;
      let height = 0;
      while (fit < lines.length && height + lines[fit]!.height <= remaining()) {
        height += lines[fit]!.height;
        fit++;
      }
      if (fit === 0) {
        if (!isFresh()) {
          startPage();
          continue;
        }
        fit = 1;
        height = lines[0]!.height;
      }
      const chunk = lines.slice(0, fit);
      lines = lines.slice(fit);
      if (first) onFirst?.();
      first = false;
      text(x, y, width, joinLines(chunk), size);
      y += height;
      if (lines.length > 0) startPage();
    }
  };

  /** The least room a block needs at the top of a page, so a heading is not left alone. */
  const leadHeight = (block: NoteBlock | undefined): number => {
    if (block === undefined) return 0;
    switch (block.type) {
      case "text": {
        const size =
          block.style === "note" ? FONT.note : block.style === "heading" ? FONT.heading : FONT.body;
        return linesHeight(wrapLines(block.text, CONTENT_WIDTH, size).slice(0, 2));
      }
      case "math":
        return mathLineHeight(block.lines[0] ?? "", FONT.math);
      case "table":
        return 2 * lineHeight(FONT.cell);
      case "diagram":
        return DIAGRAM_HEIGHT;
      case "space":
        return Math.min(SPACE_HEIGHT[block.height], BOTTOM - TOP - 200);
    }
  };

  for (const [blockIndex, block] of spec.blocks.entries()) {
    switch (block.type) {
      case "text": {
        const style = block.style ?? "body";
        if (style === "heading") {
          const heading = linesHeight(wrapLines(block.text, CONTENT_WIDTH, FONT.heading));
          ensure(12 + heading + BLOCK_GAP + leadHeight(spec.blocks[blockIndex + 1]));
          if (!isFresh()) y += 12;
          flow(block.text, MARGIN_X, CONTENT_WIDTH, FONT.heading);
        } else if (style === "step") {
          stepNumber += 1;
          const label = `${stepNumber}.`;
          flow(block.text, MARGIN_X + STEP_INDENT, CONTENT_WIDTH - STEP_INDENT, FONT.step, () =>
            text(MARGIN_X, y, STEP_INDENT, label, FONT.step),
          );
        } else if (style === "note") {
          let top = 0;
          let startPageCount = 0;
          flow(block.text, MARGIN_X + NOTE_INDENT, CONTENT_WIDTH - NOTE_INDENT, FONT.note, () => {
            top = y;
            startPageCount = pages.length;
          });
          // A side bar marks the note; skip it when the note split across pages.
          if (pages.length === startPageCount) {
            page.s.push(
              polyline([
                [MARGIN_X + 6, top + 4],
                [MARGIN_X + 6, y - 4],
              ]),
            );
          }
        } else {
          flow(block.text, MARGIN_X, CONTENT_WIDTH, FONT.body);
        }
        break;
      }
      case "math": {
        // Each line is one display formula; the sheet typesets it and shrinks it to fit.
        const width = CONTENT_WIDTH - MATH_INDENT;
        const heights = block.lines.map((line) => mathLineHeight(line, FONT.math));
        ensure(heights.slice(0, 2).reduce((sum, height) => sum + height, 0));
        block.lines.forEach((line, index) => {
          const height = heights[index]!;
          ensure(height);
          const tex = line.trim().replace(/^\$+|\$+$/g, "");
          if (tex !== "") text(MARGIN_X + MATH_INDENT, y, width, `$$${tex}$$`, FONT.math);
          y += height;
        });
        break;
      }
      case "space": {
        const height = Math.min(SPACE_HEIGHT[block.height], BOTTOM - TOP - 200);
        // Room at the end of the content uses what is left of the page instead of a blank page.
        const trailing = spec.blocks.slice(blockIndex + 1).every((next) => next.type === "space");
        if (!trailing) ensure(height);
        y += Math.min(height, remaining());
        break;
      }
      case "table": {
        const columns = Math.max(...block.rows.map((row) => row.length));
        const cellWidth = CONTENT_WIDTH / columns;
        const innerWidth = cellWidth - 2 * CELL_PAD;
        const rowHeights = block.rows.map(
          (row) =>
            Math.max(
              lineHeight(FONT.cell),
              ...row.map((cell) => linesHeight(wrapLines(cell, innerWidth, FONT.cell))),
            ) +
            2 * CELL_PAD,
        );
        let segmentTop = y;
        let segmentRows: number[] = [];
        const closeSegment = () => {
          if (segmentRows.length === 0) return;
          const bottom = y;
          const left = MARGIN_X;
          const right = MARGIN_X + CONTENT_WIDTH;
          let edge = segmentTop;
          page.s.push(
            polyline([
              [left, edge],
              [right, edge],
            ]),
          );
          for (const height of segmentRows) {
            edge += height;
            page.s.push(
              polyline([
                [left, edge],
                [right, edge],
              ]),
            );
          }
          for (let column = 0; column <= columns; column++) {
            const x = left + column * cellWidth;
            page.s.push(
              polyline([
                [x, segmentTop],
                [x, bottom],
              ]),
            );
          }
          segmentRows = [];
        };
        ensure(rowHeights[0]!);
        segmentTop = y;
        block.rows.forEach((row, rowIndex) => {
          const height = rowHeights[rowIndex]!;
          if (height > remaining() && segmentRows.length > 0) {
            closeSegment();
            startPage();
            segmentTop = y;
          }
          row.forEach((cell, column) => {
            if (cell.trim() === "") return;
            text(
              MARGIN_X + column * cellWidth + CELL_PAD,
              y + CELL_PAD,
              innerWidth,
              cell,
              FONT.cell,
            );
          });
          segmentRows.push(height);
          y += height;
        });
        closeSegment();
        break;
      }
      case "diagram": {
        ensure(DIAGRAM_HEIGHT);
        const top = y;
        const left = MARGIN_X;
        const width = CONTENT_WIDTH;
        const sx = (x: number) => left + (clampUnit(x) / 100) * width;
        const sy = (value: number) =>
          top + DIAGRAM_HEIGHT - (clampUnit(value) / 100) * DIAGRAM_HEIGHT;
        const unitR = DIAGRAM_HEIGHT / 100;
        const label = (value: string | undefined, cx: number, cy: number, size = FONT.cell) => {
          if (value === undefined || value.trim() === "") return;
          const w = Math.min(width, textWidth(value, size) + 8);
          const x = Math.max(left, Math.min(left + width - w, cx - w / 2));
          text(x, cy - lineHeight(size) / 2, w, value, size);
        };
        for (const shape of block.shapes) {
          switch (shape.type) {
            case "box": {
              const x0 = sx(shape.x);
              const x1 = sx(shape.x + shape.w);
              const y0 = sy(shape.y);
              const y1 = sy(shape.y + shape.h);
              page.s.push(
                polyline([
                  [x0, y0],
                  [x1, y0],
                  [x1, y1],
                  [x0, y1],
                  [x0, y0],
                ]),
              );
              label(shape.label, (x0 + x1) / 2, (y0 + y1) / 2);
              break;
            }
            case "circle": {
              const cx = sx(shape.cx);
              const cy = sy(shape.cy);
              page.s.push(polyline(circlePoints(cx, cy, Math.max(2, clampUnit(shape.r) * unitR))));
              label(shape.label, cx, cy);
              break;
            }
            case "arrow": {
              const from: NotePoint = [sx(px(shape.from)), sy(py(shape.from))];
              const to: NotePoint = [sx(px(shape.to)), sy(py(shape.to))];
              page.s.push(...arrowStrokes(from, to));
              label(shape.label, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 24);
              break;
            }
            case "line":
              page.s.push(
                polyline([
                  [sx(px(shape.from)), sy(py(shape.from))],
                  [sx(px(shape.to)), sy(py(shape.to))],
                ]),
              );
              break;
            case "axes": {
              const origin: NotePoint = [left + 40, top + DIAGRAM_HEIGHT - 40];
              page.s.push(...arrowStrokes(origin, [left + width, origin[1]]));
              page.s.push(...arrowStrokes(origin, [origin[0], top]));
              label(shape.xLabel, left + width - 60, origin[1] + 28);
              if (shape.yLabel !== undefined && shape.yLabel.trim() !== "") {
                text(
                  origin[0] + 16,
                  top,
                  Math.min(width / 2, textWidth(shape.yLabel, FONT.cell) + 8),
                  shape.yLabel,
                  FONT.cell,
                );
              }
              break;
            }
            case "points":
              for (const point of shape.points) {
                page.s.push(polyline(circlePoints(sx(px(point)), sy(py(point)), POINT_RADIUS)));
              }
              break;
          }
        }
        y = top + DIAGRAM_HEIGHT;
        break;
      }
    }
    y += BLOCK_GAP;
    if (pages.length > NOTE_COMPOSE_MAX_OUTPUT_PAGES) {
      return {
        ok: false,
        problem: `The content needs over ${NOTE_COMPOSE_MAX_OUTPUT_PAGES} pages; split it over more calls.`,
      };
    }
  }

  if (pages.some((entry) => entry.i.length > NOTE_SHEET_MAX_PAGE_ITEMS)) {
    return {
      ok: false,
      problem: `A page would hold over ${NOTE_SHEET_MAX_PAGE_ITEMS} text boxes; use fewer table cells or labels.`,
    };
  }
  return { ok: true, pages };
}
