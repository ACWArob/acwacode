import type { Shape } from "./noteShapes.logic";

export const PAGE_WIDTH = 1200;
export const PAGE_HEIGHT = 1600;
const MAX_ATTACHED_PAGES = 8;
export const NOTE_SHEET_DEFAULT_PROMPT = "Read my handwritten notes.";
export const NOTE_SHEET_TYPED_NOTES_PROMPT =
  "Transcribe my handwritten notes into clean typed notes. Keep my structure, fix nothing but spelling.";
export const NOTE_COLORS = ["#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea"] as const;
export const HIGHLIGHTER_COLORS = ["#facc15", "#4ade80", "#60a5fa", "#f472b6", "#fb923c"] as const;
export const NOTE_WIDTHS = [2, 4, 8] as const;
export const HIGHLIGHTER_WIDTH_FACTOR = 6;
export const ERASER_RADIUS = 14;
export const MAX_STORED_CHARS = 1_500_000;

const MAX_PAGES = 200;
const MAX_HISTORY = 100;
const STORAGE_VERSION = 1;

export type NoteTool = "pen" | "highlighter" | "line" | "eraser" | "lasso";
export const PAPER_STYLES = [
  "blank",
  "narrow",
  "lined",
  "wide",
  "grid",
  "dots",
  "cornell",
] as const;
export type PaperStyle = (typeof PAPER_STYLES)[number];

export interface NotePoint {
  readonly x: number;
  readonly y: number;
  /** Pen pressure, 0..1; mouse and touch record 0.5. */
  readonly p: number;
}

export interface NoteStroke {
  readonly tool: "pen" | "highlighter";
  readonly color: string;
  readonly width: number;
  readonly points: ReadonlyArray<NotePoint>;
}

export type PageStrokes = ReadonlyArray<NoteStroke>;

export interface NotePage {
  readonly strokes: PageStrokes;
  readonly past: ReadonlyArray<PageStrokes>;
  readonly future: ReadonlyArray<PageStrokes>;
}

export interface NoteSheet {
  readonly pages: ReadonlyArray<NotePage>;
  readonly current: number;
  readonly paper: PaperStyle;
}

export const pageOf = (strokes: PageStrokes = []): NotePage => ({ strokes, past: [], future: [] });

export const emptySheet = (): NoteSheet => ({ pages: [pageOf()], current: 0, paper: "lined" });

export const currentPage = (sheet: NoteSheet): NotePage =>
  sheet.pages[sheet.current] ?? sheet.pages[0] ?? pageOf();

export function editPage(page: NotePage, strokes: PageStrokes): NotePage {
  if (strokes === page.strokes) return page;
  return { strokes, past: [...page.past, page.strokes].slice(-MAX_HISTORY), future: [] };
}

export function undoPage(page: NotePage): NotePage {
  const previous = page.past.at(-1);
  if (previous === undefined) return page;
  return {
    strokes: previous,
    past: page.past.slice(0, -1),
    future: [page.strokes, ...page.future],
  };
}

export function redoPage(page: NotePage): NotePage {
  const [next, ...future] = page.future;
  if (next === undefined) return page;
  return { strokes: next, past: [...page.past, page.strokes], future };
}

export function updateCurrentPage(
  sheet: NoteSheet,
  update: (page: NotePage) => NotePage,
): NoteSheet {
  const page = currentPage(sheet);
  const next = update(page);
  if (next === page) return sheet;
  return {
    ...sheet,
    pages: sheet.pages.map((entry, index) => (index === sheet.current ? next : entry)),
  };
}

export function goToPage(sheet: NoteSheet, index: number): NoteSheet {
  const current = Math.max(0, Math.min(sheet.pages.length - 1, index));
  return current === sheet.current ? sheet : { ...sheet, current };
}

function insertAfterCurrent(sheet: NoteSheet, page: NotePage): NoteSheet {
  if (sheet.pages.length >= MAX_PAGES) return sheet;
  const at = sheet.current + 1;
  return {
    ...sheet,
    pages: [...sheet.pages.slice(0, at), page, ...sheet.pages.slice(at)],
    current: at,
  };
}

export const addPage = (sheet: NoteSheet): NoteSheet => insertAfterCurrent(sheet, pageOf());

export const duplicatePage = (sheet: NoteSheet): NoteSheet =>
  insertAfterCurrent(sheet, pageOf(currentPage(sheet).strokes));

export const clearPage = (sheet: NoteSheet): NoteSheet =>
  updateCurrentPage(sheet, (page) => (page.strokes.length === 0 ? page : editPage(page, [])));

/** The last page is cleared instead, so a sheet always has a page. */
export function deletePage(sheet: NoteSheet): NoteSheet {
  if (sheet.pages.length <= 1) return clearPage(sheet);
  const pages = sheet.pages.filter((_, index) => index !== sheet.current);
  return { ...sheet, pages, current: Math.min(sheet.current, pages.length - 1) };
}

export function sheetView(sheet: NoteSheet) {
  const page = currentPage(sheet);
  return {
    current: sheet.current,
    count: sheet.pages.length,
    paper: sheet.paper,
    canUndo: page.past.length > 0,
    canRedo: page.future.length > 0,
    hasInk: page.strokes.length > 0,
    anyInk: sheet.pages.some((entry) => entry.strokes.length > 0),
  };
}
export type NoteSheetView = ReturnType<typeof sheetView>;

const RULE_STEPS = { narrow: 36, lined: 48, wide: 64, cornell: 48 } as const;
const GRID_STEP = 40;
/** A ruled point snaps to a rule only when it is this close (page units). */
const RULE_SNAP_DISTANCE = 10;

export type PaperGeometry =
  | { readonly kind: "blank" }
  | {
      readonly kind: "ruled";
      readonly step: number;
      /** Rules run from `left` to the page edge, at multiples of `step` below `bottom`. */
      readonly left: number;
      readonly bottom: number;
      readonly cornell: boolean;
    }
  | { readonly kind: "grid" | "dots"; readonly step: number };

/** The single source of paper layout, shared by drawing, export, and snapping. */
export function paperGeometry(paper: PaperStyle): PaperGeometry {
  switch (paper) {
    case "blank":
      return { kind: "blank" };
    case "grid":
    case "dots":
      return { kind: paper, step: GRID_STEP };
    case "cornell":
      return {
        kind: "ruled",
        step: RULE_STEPS.cornell,
        left: Math.round(PAGE_WIDTH * 0.22),
        bottom: Math.round(PAGE_HEIGHT * 0.82),
        cornell: true,
      };
    default:
      return {
        kind: "ruled",
        step: RULE_STEPS[paper],
        left: 0,
        bottom: PAGE_HEIGHT,
        cornell: false,
      };
  }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Grid and dots snap to the nearest intersection; ruled paper snaps y to a nearby rule. */
export function snapToPaper<T extends { readonly x: number; readonly y: number }>(
  point: T,
  paper: PaperStyle,
): T {
  const geometry = paperGeometry(paper);
  if (geometry.kind === "grid" || geometry.kind === "dots") {
    const { step } = geometry;
    return {
      ...point,
      x: clamp(Math.round(point.x / step) * step, 0, PAGE_WIDTH),
      y: clamp(Math.round(point.y / step) * step, 0, PAGE_HEIGHT),
    };
  }
  if (geometry.kind === "ruled") {
    const y = Math.round(point.y / geometry.step) * geometry.step;
    if (y >= geometry.step && y < geometry.bottom && Math.abs(y - point.y) <= RULE_SNAP_DISTANCE) {
      return { ...point, y };
    }
  }
  return point;
}

/** On grid and dots paper, line and arrow ends and rectangle corners land on the grid. */
export function snapShape(shape: Shape, paper: PaperStyle): Shape {
  const kind = paperGeometry(paper).kind;
  if (kind !== "grid" && kind !== "dots") return shape;
  const snap = (point: { x: number; y: number }) => snapToPaper(point, paper);
  switch (shape.kind) {
    case "line":
    case "arrow": {
      const from = snap(shape.from);
      const to = snap(shape.to);
      return from.x === to.x && from.y === to.y ? shape : { ...shape, from, to };
    }
    case "rectangle": {
      const a = snap({ x: shape.x, y: shape.y });
      const b = snap({ x: shape.x + shape.width, y: shape.y + shape.height });
      const width = Math.abs(b.x - a.x);
      const height = Math.abs(b.y - a.y);
      if (width === 0 || height === 0) return shape;
      return { kind: "rectangle", x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height };
    }
    default:
      return shape;
  }
}

/** Once a pen has been seen, fingers scroll instead of drawing (palm rejection). */
export function pointerDraws(pointerType: string, penSeen: boolean): boolean {
  return pointerType !== "touch" || !penSeen;
}

export function strokeWidthAt(stroke: NoteStroke, pressure: number): number {
  return stroke.tool === "highlighter" ? stroke.width : stroke.width * (0.35 + 1.3 * pressure);
}

function distanceToSegment(px: number, py: number, a: NotePoint, b: NotePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lengthSquared));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function strokeHit(stroke: NoteStroke, x: number, y: number, radius: number): boolean {
  const reach = radius + stroke.width / 2;
  const points = stroke.points;
  if (points.length === 1) return Math.hypot(x - points[0]!.x, y - points[0]!.y) <= reach;
  for (let index = 1; index < points.length; index++) {
    if (distanceToSegment(x, y, points[index - 1]!, points[index]!) <= reach) return true;
  }
  return false;
}

/** Removes every stroke the eraser touches; returns the same array when nothing was hit. */
export function eraseAt(strokes: PageStrokes, x: number, y: number, radius: number): PageStrokes {
  const kept = strokes.filter((stroke) => !strokeHit(stroke, x, y, radius));
  return kept.length === strokes.length ? strokes : kept;
}

/** The inked rows of a page plus padding, clamped to the page; null for an empty page. */
export function inkVerticalRange(
  strokes: PageStrokes,
  padding: number,
): { readonly top: number; readonly bottom: number } | null {
  let top = Infinity;
  let bottom = -Infinity;
  for (const stroke of strokes) {
    const half = stroke.width * (stroke.tool === "pen" ? 1 : 0.5);
    for (const point of stroke.points) {
      top = Math.min(top, point.y - half);
      bottom = Math.max(bottom, point.y + half);
    }
  }
  if (top === Infinity) return null;
  return {
    top: Math.max(0, Math.floor(top - padding)),
    bottom: Math.min(PAGE_HEIGHT, Math.ceil(bottom + padding)),
  };
}

export function inkedPageIndexes(sheet: NoteSheet): number[] {
  return sheet.pages.flatMap((page, index) => (page.strokes.length > 0 ? [index] : []));
}

/** Pages "Attach all pages" sends, in order, and how many were left out by the cap. */
export function pagesToAttach(sheet: NoteSheet, cap = MAX_ATTACHED_PAGES) {
  const inked = inkedPageIndexes(sheet);
  return { indexes: inked.slice(0, cap), leftOut: Math.max(0, inked.length - cap) };
}

const LAUNCH_PHRASES = new Set([
  "start study mode",
  "study mode",
  "open notes",
  "create note sheet",
]);

export function isStudyModeLaunchPhrase(prompt: string): boolean {
  return LAUNCH_PHRASES.has(prompt.trim().replace(/\s+/g, " ").toLowerCase());
}

export function noteSheetPdfName(threadTitle: string, date: Date): string {
  const title = threadTitle
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  return `${title ? title.slice(0, 80) : "Study"} notes ${day}.pdf`;
}

const round = (value: number) => Math.round(value * 10) / 10;

export function serializeSheet(sheet: NoteSheet, maxChars = MAX_STORED_CHARS): string | null {
  const text = JSON.stringify({
    v: STORAGE_VERSION,
    current: sheet.current,
    paper: sheet.paper,
    pages: sheet.pages.map((page) =>
      page.strokes.map((stroke) => ({
        t: stroke.tool === "pen" ? "p" : "h",
        c: stroke.color,
        w: stroke.width,
        d: stroke.points.flatMap((point) => [
          round(point.x),
          round(point.y),
          Math.round(point.p * 100) / 100,
        ]),
      })),
    ),
  });
  return text.length > maxChars ? null : text;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function parseStroke(value: unknown): NoteStroke | null {
  if (!value || typeof value !== "object") return null;
  const { t, c, w, d } = value as Record<string, unknown>;
  if (t !== "p" && t !== "h") return null;
  if (typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) return null;
  if (!isFiniteNumber(w) || w <= 0 || w > 100) return null;
  if (!Array.isArray(d) || d.length === 0 || d.length % 3 !== 0 || !d.every(isFiniteNumber)) {
    return null;
  }
  const points: NotePoint[] = [];
  for (let index = 0; index < d.length; index += 3) {
    points.push({ x: d[index]!, y: d[index + 1]!, p: Math.max(0, Math.min(1, d[index + 2]!)) });
  }
  return { tool: t === "p" ? "pen" : "highlighter", color: c, width: w, points };
}

/** Null for anything that is not a stored sheet; a bad stroke is dropped, not the sheet. */
export function parseSheet(raw: string | null): NoteSheet | null {
  if (raw === null || raw.length > MAX_STORED_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { v, current, paper, pages } = value as Record<string, unknown>;
  if (v !== STORAGE_VERSION || !Array.isArray(pages) || pages.length === 0) return null;
  if (pages.length > MAX_PAGES || !pages.every(Array.isArray)) return null;
  const parsedPages = pages.map((strokes: unknown[]) =>
    pageOf(strokes.flatMap((stroke) => parseStroke(stroke) ?? [])),
  );
  return {
    pages: parsedPages,
    current: Number.isSafeInteger(current)
      ? Math.max(0, Math.min(parsedPages.length - 1, current as number))
      : 0,
    paper: PAPER_STYLES.find((style) => style === paper) ?? "lined",
  };
}

export interface PdfJpegPage {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** PDF page width in points (A4 width); each page's height follows its image's aspect. */
const PDF_PAGE_WIDTH = 595.28;

/** A minimal PDF with one full-page JPEG per page. */
export function buildJpegPdf(pages: ReadonlyArray<PdfJpegPage>): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };

  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageIds = pages.map((_, index) => 3 + index * 3);
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  pages.forEach((page, index) => {
    const pageId = pageIds[index]!;
    const width = PDF_PAGE_WIDTH.toFixed(2);
    const height = ((PDF_PAGE_WIDTH * page.height) / page.width).toFixed(2);
    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 ${pageId + 2} 0 R >> >> /Contents ${pageId + 1} 0 R >>`,
    );
    const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    object(pageId + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[pageId + 2] = length;
    push(
      `${pageId + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    push("\nendstream\nendobj\n");
  });

  const size = 3 + pages.length * 3;
  const xrefOffset = length;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let id = 1; id < size; id++) xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  push(`${xref}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
