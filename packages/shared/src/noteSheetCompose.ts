/**
 * Lays out an agent-written note sheet page from a small block spec. The output follows the
 * stored sheet format the web note sheet reads: pen strokes as flat x,y,pressure lists and text
 * items that wrap to their width, on a 1200 x 1600 page. Text height is estimated without a DOM,
 * so widths and line heights here are deliberately wider than the renderer's.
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
const MAX_PAGE_ITEMS = 200;

type NoteTextStyle = "heading" | "body" | "step" | "note";
type NoteSpaceHeight = "small" | "medium" | "large";
type NotePoint = readonly [x: number, y: number];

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
      readonly from: NotePoint;
      readonly to: NotePoint;
      readonly label?: string | undefined;
    }
  | { readonly type: "line"; readonly from: NotePoint; readonly to: NotePoint }
  | {
      readonly type: "axes";
      readonly xLabel?: string | undefined;
      readonly yLabel?: string | undefined;
    }
  | { readonly type: "points"; readonly points: ReadonlyArray<NotePoint> };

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
// The renderer uses 1.3 and a sans font averaging about 0.5em; both estimates leave room.
const LINE_HEIGHT = 1.45;
const CHAR_WIDTH = 0.6;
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
const charsPerLine = (width: number, size: number) =>
  Math.max(1, Math.floor(width / (size * CHAR_WIDTH)));
const textWidth = (text: string, size: number) => text.length * size * CHAR_WIDTH;

/** Estimated lines, each tagged with whether a paragraph (hard newline) ends after it. */
function wrapLines(text: string, width: number, size: number) {
  const max = charsPerLine(width, size);
  const lines: Array<{ text: string; breakAfter: boolean }> = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    const push = () => {
      lines.push({ text: line, breakAfter: false });
      line = "";
    };
    for (const word of paragraph.split(" ").filter((part) => part !== "")) {
      if (line !== "" && line.length + 1 + word.length <= max) {
        line = `${line} ${word}`;
        continue;
      }
      if (line !== "") push();
      let rest = word;
      while (rest.length > max) {
        line = rest.slice(0, max);
        push();
        rest = rest.slice(max);
      }
      line = rest;
    }
    lines.push({ text: line, breakAfter: true });
  }
  return lines;
}

const joinLines = (lines: ReadonlyArray<{ text: string; breakAfter: boolean }>) =>
  lines
    .map((line, index) =>
      index === lines.length - 1 ? line.text : `${line.text}${line.breakAfter ? "\n" : " "}`,
    )
    .join("");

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
    const underline = TOP + lines.length * lineHeight(FONT.title) + 6;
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
    const perLine = lineHeight(size);
    ensure(Math.min(lines.length, 2) * perLine);
    let first = true;
    while (lines.length > 0) {
      let fit = Math.floor(remaining() / perLine);
      if (fit < 1) {
        startPage();
        fit = Math.max(1, Math.floor(remaining() / perLine));
      }
      const chunk = lines.slice(0, fit);
      lines = lines.slice(fit);
      if (first) onFirst?.();
      first = false;
      const top = y;
      text(x, top, width, joinLines(chunk), size);
      y += chunk.length * perLine;
      if (lines.length > 0) startPage();
    }
  };

  for (const block of spec.blocks) {
    switch (block.type) {
      case "text": {
        const style = block.style ?? "body";
        if (style === "heading") {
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
        const width = CONTENT_WIDTH - MATH_INDENT;
        const heights = block.lines.map(
          (line) => wrapLines(line, width, FONT.math).length * lineHeight(FONT.math),
        );
        ensure(heights.reduce((sum, height) => sum + height, 0));
        block.lines.forEach((line, index) => {
          const height = heights[index]!;
          ensure(height);
          if (line.trim() !== "") text(MARGIN_X + MATH_INDENT, y, width, line, FONT.math);
          y += height;
        });
        break;
      }
      case "space": {
        const height = Math.min(SPACE_HEIGHT[block.height], BOTTOM - TOP - 200);
        ensure(height);
        y += Math.min(height, remaining());
        break;
      }
      case "table": {
        const columns = Math.max(...block.rows.map((row) => row.length));
        const cellWidth = CONTENT_WIDTH / columns;
        const innerWidth = cellWidth - 2 * CELL_PAD;
        const rowHeights = block.rows.map(
          (row) =>
            Math.max(1, ...row.map((cell) => wrapLines(cell, innerWidth, FONT.cell).length)) *
              lineHeight(FONT.cell) +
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
              const from: NotePoint = [sx(shape.from[0]), sy(shape.from[1])];
              const to: NotePoint = [sx(shape.to[0]), sy(shape.to[1])];
              page.s.push(...arrowStrokes(from, to));
              label(shape.label, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 24);
              break;
            }
            case "line":
              page.s.push(
                polyline([
                  [sx(shape.from[0]), sy(shape.from[1])],
                  [sx(shape.to[0]), sy(shape.to[1])],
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
              for (const [x, value] of shape.points) {
                page.s.push(polyline(circlePoints(sx(x), sy(value), POINT_RADIUS)));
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

  if (pages.some((entry) => entry.i.length > MAX_PAGE_ITEMS)) {
    return {
      ok: false,
      problem: `A page would hold over ${MAX_PAGE_ITEMS} text boxes; use fewer table cells or labels.`,
    };
  }
  return { ok: true, pages };
}
