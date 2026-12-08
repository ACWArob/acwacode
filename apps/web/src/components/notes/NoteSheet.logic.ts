import { noteInkHash, noteItemTombstone } from "@t3tools/shared/noteInk";
import { NOTE_SHEET_AGENT_INK } from "@t3tools/shared/noteSheetCompose";

import {
  approxMeasure,
  layoutRichText,
  type MeasureText,
  type ProseStyle,
  type RichTextLayout,
} from "@t3tools/shared/noteMath";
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
// Under the server's 8 MiB document limit; a sheet past it can no longer be saved anywhere.
export const MAX_STORED_CHARS = 6_000_000;

export const MAX_PAGE_ITEMS = 200;
export const MAX_TEXT_CHARS = 4000;
const MAX_IMAGE_SRC_CHARS = 1_500_000;
const MAX_TITLE_CHARS = 200;
/** Font sizes (page units) the Text tool offers, one per width button. */
export const TEXT_SIZES = [28, 40, 56] as const;
export const TEXT_LINE_HEIGHT = 1.3;
// KaTeX's text face first, so prose and typeset math share one typeface on screen and in exports.
export const TEXT_FONT_FAMILY =
  'KaTeX_Main, "Latin Modern Roman", "Iowan Old Style", Palatino, Georgia, serif';

const MAX_PAGES = 200;
const MAX_HISTORY = 100;
const STORAGE_VERSION = 1;

export type NoteTool = "pen" | "highlighter" | "line" | "text" | "eraser" | "lasso" | "move";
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

/** A typed text box; it wraps to `width`, and `size` is its font size in page units. */
export interface NoteTextItem {
  readonly kind: "text";
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
  readonly size: number;
  readonly color: string;
  readonly author: "me" | "agent";
}

export interface NoteImageItem {
  readonly kind: "image";
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** A `data:image/(png|jpeg|webp);base64,` URL. */
  readonly src: string;
}

export type NoteItem = NoteTextItem | NoteImageItem;
export type PageItems = ReadonlyArray<NoteItem>;

/** A PDF page drawn under the ink; `path` is workspace-relative and `page` 1-based. */
export interface NoteBackground {
  readonly kind: "pdf";
  readonly path: string;
  readonly page: number;
}

/** What undo and redo restore. */
export interface PageContent {
  readonly strokes: PageStrokes;
  readonly items: PageItems;
}

export interface NotePage extends PageContent {
  readonly background?: NoteBackground;
  readonly title?: string;
  readonly past: ReadonlyArray<PageContent>;
  readonly future: ReadonlyArray<PageContent>;
}

export interface NoteSheet {
  readonly pages: ReadonlyArray<NotePage>;
  readonly current: number;
  readonly paper: PaperStyle;
  /** Dark paper is a display preference stored with the sheet; absent means light. */
  readonly dark?: boolean;
}

export const pageOf = (
  strokes: PageStrokes = [],
  extra: {
    readonly items?: PageItems;
    readonly background?: NoteBackground | undefined;
    readonly title?: string | undefined;
  } = {},
): NotePage => ({
  strokes,
  items: extra.items ?? [],
  ...(extra.background ? { background: extra.background } : {}),
  ...(extra.title ? { title: extra.title } : {}),
  past: [],
  future: [],
});

export const emptySheet = (): NoteSheet => ({ pages: [pageOf()], current: 0, paper: "lined" });

export const currentPage = (sheet: NoteSheet): NotePage =>
  sheet.pages[sheet.current] ?? sheet.pages[0] ?? pageOf();

const contentOf = (page: NotePage): PageContent => ({ strokes: page.strokes, items: page.items });

/** One undo step that may change strokes, items, or both. */
export function editContent(page: NotePage, next: PageContent): NotePage {
  if (next.strokes === page.strokes && next.items === page.items) return page;
  return {
    ...page,
    strokes: next.strokes,
    items: next.items,
    past: [...page.past, contentOf(page)].slice(-MAX_HISTORY),
    future: [],
  };
}

export const editPage = (page: NotePage, strokes: PageStrokes): NotePage =>
  editContent(page, { strokes, items: page.items });

export const editItems = (page: NotePage, items: PageItems): NotePage =>
  editContent(page, { strokes: page.strokes, items });

export function undoPage(page: NotePage): NotePage {
  const previous = page.past.at(-1);
  if (previous === undefined) return page;
  return {
    ...page,
    ...previous,
    past: page.past.slice(0, -1),
    future: [contentOf(page), ...page.future],
  };
}

export function redoPage(page: NotePage): NotePage {
  const [next, ...future] = page.future;
  if (next === undefined) return page;
  return { ...page, ...next, past: [...page.past, contentOf(page)], future };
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

/**
 * Adopts another copy of the sheet while a text box is open. `close` is set when the box can no
 * longer stay where it was; what was typed in it then goes to the page it was opened on.
 */
export function adoptUnderTextBox(
  before: NoteSheet,
  incoming: NoteSheet,
  edit: NoteTextItem,
  typed: string,
): { readonly sheet: NoteSheet; readonly close: boolean } {
  const holds = (sheet: NoteSheet) =>
    sheet.pages[before.current]?.items.some((item) => item.id === edit.id) ?? false;
  const close = incoming.current !== before.current || (holds(before) && !holds(incoming));
  if (!close || typed === edit.text) return { sheet: incoming, close };
  const at = Math.min(before.current, incoming.pages.length - 1);
  const page = incoming.pages[at]!;
  const items = upsertTextItem(page.items, { ...edit, text: typed, author: "me" });
  if (items === page.items) return { sheet: incoming, close };
  const pages = incoming.pages.map((entry, index) =>
    index === at ? editItems(entry, items) : entry,
  );
  return { sheet: { ...incoming, pages }, close };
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

/** A page (blank by default) after the last one, which becomes current. */
export function appendPage(sheet: NoteSheet, page: NotePage = pageOf()): NoteSheet {
  if (sheet.pages.length >= MAX_PAGES) return sheet;
  return { ...sheet, pages: [...sheet.pages, page], current: sheet.pages.length };
}

/** Turns to a blank last page, adding one only when the last page is in use and there is room. */
export function openBlankPage(sheet: NoteSheet): NoteSheet {
  const last = sheet.pages.at(-1)!;
  return pageHasContent(last) || last.title
    ? appendPage(sheet)
    : goToPage(sheet, sheet.pages.length - 1);
}

/** Moves a page to another position; the current page stays current wherever it lands. */
export function movePage(sheet: NoteSheet, from: number, to: number): NoteSheet {
  const count = sheet.pages.length;
  if (from < 0 || from >= count || to < 0 || to >= count || from === to) return sheet;
  const pages = [...sheet.pages];
  const [moved] = pages.splice(from, 1);
  pages.splice(to, 0, moved!);
  const current = sheet.pages[sheet.current];
  return { ...sheet, pages, current: Math.max(0, pages.indexOf(current!)) };
}

export const setDarkPaper = (sheet: NoteSheet, dark: boolean): NoteSheet => {
  if ((sheet.dark === true) === dark) return sheet;
  const { dark: _old, ...rest } = sheet;
  return dark ? { ...rest, dark: true } : rest;
};

/** A PDF page keeps its own light look, so ink on it is never mapped for dark paper. */
export const pageShowsDark = (sheet: Pick<NoteSheet, "dark">, page: NotePage): boolean =>
  sheet.dark === true && page.background === undefined;

/** Whether an agent wrote on the page: its text, or ink in the agent's colour. */
export const pageHasAgentContent = (page: NotePage): boolean =>
  page.items.some((item) => item.kind === "text" && item.author === "agent") ||
  page.strokes.some((stroke) => stroke.color === NOTE_SHEET_AGENT_INK);

export const duplicatePage = (sheet: NoteSheet): NoteSheet => {
  const page = currentPage(sheet);
  return insertAfterCurrent(sheet, pageOf(page.strokes, page));
};

/** Removes ink and items; a PDF background and the title stay. */
export const clearPage = (sheet: NoteSheet): NoteSheet =>
  updateCurrentPage(sheet, (page) =>
    page.strokes.length === 0 && page.items.length === 0
      ? page
      : editContent(page, { strokes: [], items: [] }),
  );

/** Ink, items, or a background: worth attaching, copying, or putting in a PDF. */
export const pageHasContent = (page: NotePage): boolean =>
  page.strokes.length > 0 || page.items.length > 0 || page.background !== undefined;

/** A single page with nothing on it, which an import may replace instead of appending after. */
export const isBlankSheet = (sheet: NoteSheet): boolean =>
  sheet.pages.length === 1 && !pageHasContent(sheet.pages[0]!) && !sheet.pages[0]!.title;

/** "lecture-3-1a2b3c4d.pdf" -> "lecture-3": the imported file's name without its content hash. */
function pdfTitleStem(path: string): string {
  const name = path.split("/").at(-1) ?? path;
  return name.replace(/\.pdf$/i, "").replace(/-[0-9a-f]{8}$/i, "") || "PDF";
}

/**
 * Appends one page per PDF page number, each with that page as its background, and moves to the
 * first; a blank single-page sheet is replaced instead.
 */
export function addPdfPages(
  sheet: NoteSheet,
  path: string,
  pageNumbers: ReadonlyArray<number>,
): NoteSheet {
  const base = isBlankSheet(sheet) ? [] : sheet.pages;
  const stem = pdfTitleStem(path);
  const added = pageNumbers
    .slice(0, Math.max(0, MAX_PAGES - base.length))
    .map((page) =>
      pageOf([], { background: { kind: "pdf", path, page }, title: `${stem} p.${page}` }),
    );
  if (added.length === 0) return sheet;
  return { ...sheet, pages: [...base, ...added], current: base.length };
}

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
    dark: sheet.dark === true,
    pageDark: pageShowsDark(sheet, page),
    title: page.title ?? "",
    canUndo: page.past.length > 0,
    canRedo: page.future.length > 0,
    canClear: page.strokes.length > 0 || page.items.length > 0,
    hasInk: pageHasContent(page),
    canAddPage: sheet.pages.length < MAX_PAGES,
    anyInk: sheet.pages.some(pageHasContent),
  };
}
export type NoteSheetView = ReturnType<typeof sheetView>;

export const sameView = (a: NoteSheetView, b: NoteSheetView): boolean =>
  (Object.keys(a) as Array<keyof NoteSheetView>).every((key) => a[key] === b[key]);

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

/**
 * What a new pointer does to the gesture in progress. A second finger or a palm never interrupts
 * it; a pen or mouse always wins, since the old gesture is then a lost pointerup or a palm's scroll.
 */
export function pointerDownAction(
  active: { readonly pointerId: number; readonly pointerType: string },
  pointerType: string,
  pointerId: number,
): "ignore" | "finish-then-start" {
  if (active.pointerId === pointerId) return "finish-then-start";
  return pointerType === "touch" ? "ignore" : "finish-then-start";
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

export function strokeHit(stroke: NoteStroke, x: number, y: number, radius: number): boolean {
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

const PROSE: ProseStyle = {
  font: (size) => `${size}px ${TEXT_FONT_FAMILY}`,
  lineHeight: TEXT_LINE_HEIGHT,
};

type TextBox = Pick<NoteTextItem, "text" | "width" | "size">;

/** A text item laid out (prose wrapped, math typeset) relative to its top-left corner. */
export const layoutTextItem = (item: TextBox, measure: MeasureText): RichTextLayout =>
  layoutRichText(item.text, item.width, item.size, measure, PROSE);

/** The laid-out height; the default measurer estimates widths for callers without a canvas. */
export const textItemHeight = (item: TextBox, measure: MeasureText = approxMeasure): number =>
  layoutTextItem(item, measure).height;

/** An item's box on the page; text height comes from its layout. */
export interface ItemRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The topmost item under a point, or null. */
export function itemAt(rects: ReadonlyArray<ItemRect>, x: number, y: number): string | null {
  for (let index = rects.length - 1; index >= 0; index--) {
    const rect = rects[index]!;
    if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) {
      return rect.id;
    }
  }
  return null;
}

/** Like `inkVerticalRange`, but also covering item boxes. */
export function contentVerticalRange(
  strokes: PageStrokes,
  rects: ReadonlyArray<ItemRect>,
  padding: number,
): { readonly top: number; readonly bottom: number } | null {
  const ink = inkVerticalRange(strokes, padding);
  if (rects.length === 0) return ink;
  let top = ink?.top ?? Infinity;
  let bottom = ink?.bottom ?? -Infinity;
  for (const rect of rects) {
    top = Math.min(top, Math.max(0, Math.floor(rect.y - padding)));
    bottom = Math.max(bottom, Math.min(PAGE_HEIGHT, Math.ceil(rect.y + rect.height + padding)));
  }
  return bottom > top ? { top, bottom } : null;
}

export function translateItems(
  items: PageItems,
  ids: ReadonlySet<string>,
  dx: number,
  dy: number,
): PageItems {
  return items.map((item) =>
    ids.has(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item,
  );
}

const TEXT_SIZE_MIN = 6;
const TEXT_SIZE_MAX = 300;

/** Scales positions and sizes (box widths, image heights, font sizes) about `origin`. */
export function scaleItems(
  items: PageItems,
  ids: ReadonlySet<string>,
  factor: number,
  origin: { readonly x: number; readonly y: number },
): PageItems {
  return items.map((item): NoteItem => {
    if (!ids.has(item.id)) return item;
    const moved = {
      x: origin.x + (item.x - origin.x) * factor,
      y: origin.y + (item.y - origin.y) * factor,
      width: item.width * factor,
    };
    return item.kind === "text"
      ? { ...item, ...moved, size: clamp(item.size * factor, TEXT_SIZE_MIN, TEXT_SIZE_MAX) }
      : { ...item, ...moved, height: item.height * factor };
  });
}

/** Copies of the chosen items, offset and with fresh ids, ready to append. */
export function duplicateItems(
  items: PageItems,
  offset: { readonly x: number; readonly y: number },
  newId: () => string,
): NoteItem[] {
  return items.map((item) => ({
    ...item,
    id: newId(),
    x: item.x + offset.x,
    y: item.y + offset.y,
  }));
}

/** Appends, keeping the per-page cap; returns the same array when the page is full. */
export const addItems = (items: PageItems, added: ReadonlyArray<NoteItem>): PageItems =>
  added.length === 0 || items.length + added.length > MAX_PAGE_ITEMS ? items : [...items, ...added];

/**
 * Replaces the text item with the same id, or appends it; blank text removes it. Returns the same
 * array when nothing changed.
 */
export function upsertTextItem(items: PageItems, item: NoteTextItem): PageItems {
  const index = items.findIndex((entry) => entry.id === item.id);
  const text = item.text.slice(0, MAX_TEXT_CHARS);
  if (text.trim() === "") return index < 0 ? items : items.filter((_, k) => k !== index);
  if (index < 0) return addItems(items, [{ ...item, text }]);
  const old = items[index]!;
  // Typing in an agent's box makes it the user's, so a page rewrite cannot erase their words.
  const typedIn = old.kind === "text" && old.text !== text;
  const next: NoteTextItem = { ...item, text, author: typedIn ? "me" : item.author };
  if (old.kind === "text" && old.text === text && old.x === next.x && old.y === next.y) {
    if (old.width === next.width && old.size === next.size && old.color === next.color) {
      return items;
    }
  }
  return items.map((entry, k) => (k === index ? next : entry));
}

/**
 * A cheap hash of a page's items and background (image data by id and length only), so the
 * auto-send fingerprint changes when they do; null when the page has neither.
 */
export function pageExtrasFingerprint(page: NotePage): string | null {
  if (page.items.length === 0 && !page.background) return null;
  let hash = 0x811c9dc5;
  const mixText = (text: string) => {
    for (let index = 0; index < text.length; index++) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    }
  };
  for (const item of page.items) {
    mixText(`${item.kind}|${item.id}|${round(item.x)}|${round(item.y)}|${round(item.width)}|`);
    mixText(
      item.kind === "text"
        ? `${item.text}|${item.size}|${item.color}`
        : `${round(item.height)}|${item.src.length}`,
    );
  }
  if (page.background) mixText(`${page.background.path}|${page.background.page}`);
  return `${page.items.length}:${(hash >>> 0).toString(36)}`;
}

/** Short random ids; `crypto.randomUUID` is missing on plain-http LAN origins. */
export const noteItemId = (): string =>
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Pages with anything on them (ink, items, or a background). */
export function inkedPageIndexes(sheet: NoteSheet): number[] {
  return sheet.pages.flatMap((page, index) => (pageHasContent(page) ? [index] : []));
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

const serializeStroke = (stroke: NoteStroke) => ({
  t: stroke.tool === "pen" ? "p" : "h",
  c: stroke.color,
  w: stroke.width,
  d: stroke.points.flatMap((point) => [
    round(point.x),
    round(point.y),
    Math.round(point.p * 100) / 100,
  ]),
});

const serializeItem = (item: NoteItem) =>
  item.kind === "text"
    ? {
        k: "t",
        id: item.id,
        x: round(item.x),
        y: round(item.y),
        w: round(item.width),
        text: item.text,
        z: round(item.size),
        c: item.color,
        a: item.author === "agent" ? "a" : "m",
      }
    : {
        k: "i",
        id: item.id,
        x: round(item.x),
        y: round(item.y),
        w: round(item.width),
        h: round(item.height),
        src: item.src,
      };

/** A plain stroke array when the page has only ink, so older sheets keep their exact shape. */
function serializePage(page: NotePage) {
  const strokes = page.strokes.map(serializeStroke);
  if (page.items.length === 0 && !page.background && !page.title) return strokes;
  return {
    s: strokes,
    ...(page.items.length > 0 ? { i: page.items.map(serializeItem) } : {}),
    ...(page.background
      ? { b: { k: "pdf", path: page.background.path, page: page.background.page } }
      : {}),
    ...(page.title ? { n: page.title } : {}),
  };
}

/** Hashes of the strokes and items `next` removed from `previous` (erased, cleared, moved, deleted). */
export function erasedInkHashes(previous: NoteSheet, next: NoteSheet): string[] {
  if (previous.pages === next.pages) return [];
  const nextPages = new Set(next.pages);
  const changed = previous.pages.filter((page) => !nextPages.has(page));
  if (changed.length === 0) return [];
  const kept = new Set<unknown>();
  for (const page of next.pages) {
    for (const stroke of page.strokes) kept.add(stroke);
    for (const item of page.items) kept.add(item);
  }
  const erased: string[] = [];
  for (const page of changed) {
    for (const stroke of page.strokes) {
      if (!kept.has(stroke)) erased.push(noteInkHash(serializeStroke(stroke)));
    }
    for (const item of page.items) {
      if (!kept.has(item)) erased.push(noteItemTombstone(item.id));
    }
  }
  return erased;
}

export function serializeSheet(sheet: NoteSheet, maxChars = MAX_STORED_CHARS): string | null {
  const text = JSON.stringify({
    v: STORAGE_VERSION,
    current: sheet.current,
    paper: sheet.paper,
    ...(sheet.dark ? { dark: true } : {}),
    pages: sheet.pages.map(serializePage),
  });
  return text.length > maxChars ? null : text;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function parseStroke(value: unknown): NoteStroke | null {
  if (!value || typeof value !== "object") return null;
  const { t, c, w, d } = value as Record<string, unknown>;
  if (t !== "p" && t !== "h") return null;
  if (!isColor(c)) return null;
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

const IMAGE_SRC = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const inRange = (value: unknown, min: number, max: number): value is number =>
  isFiniteNumber(value) && value >= min && value <= max;
const isX = (value: unknown): value is number => inRange(value, -4 * PAGE_WIDTH, 4 * PAGE_WIDTH);
const isY = (value: unknown): value is number => inRange(value, -4 * PAGE_HEIGHT, 4 * PAGE_HEIGHT);
const isSize = (value: unknown, limit: number): value is number =>
  isFiniteNumber(value) && value > 0 && value <= limit;

function parseItem(value: unknown): NoteItem | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const { k, id, x, y, w } = entry;
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  if (!isX(x) || !isY(y) || !isSize(w, 4 * PAGE_WIDTH)) return null;
  if (k === "t") {
    const { text, z, c, a } = entry;
    if (typeof text !== "string" || text.length > MAX_TEXT_CHARS || text.trim() === "") {
      return null;
    }
    if (!inRange(z, TEXT_SIZE_MIN, TEXT_SIZE_MAX) || !isColor(c) || (a !== "m" && a !== "a")) {
      return null;
    }
    const author = a === "a" ? "agent" : "me";
    return { kind: "text", id, x, y, width: w, text, size: z, color: c, author };
  }
  if (k === "i") {
    const { h, src } = entry;
    if (!isSize(h, 4 * PAGE_HEIGHT) || typeof src !== "string") return null;
    if (src.length > MAX_IMAGE_SRC_CHARS || !IMAGE_SRC.test(src)) return null;
    return { kind: "image", id, x, y, width: w, height: h, src };
  }
  return null;
}

function parseBackground(value: unknown): NoteBackground | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { k, path, page } = value as Record<string, unknown>;
  if (k !== "pdf" || typeof path !== "string" || path.length === 0 || path.length > 1024) {
    return undefined;
  }
  if (path.includes("\0") || !Number.isSafeInteger(page) || (page as number) < 1) return undefined;
  return { kind: "pdf", path, page: page as number };
}

/** Valid items in order, without repeated ids, up to the per-page cap. */
function parseItems(value: unknown): NoteItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: NoteItem[] = [];
  for (const entry of value) {
    if (items.length >= MAX_PAGE_ITEMS) break;
    const item = parseItem(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

const parseStrokes = (value: unknown): NoteStroke[] =>
  Array.isArray(value) ? value.flatMap((stroke) => parseStroke(stroke) ?? []) : [];

/** A legacy stroke array or a `{ s, i, b, n }` page; null for anything else. */
function parsePage(value: unknown): NotePage | null {
  if (Array.isArray(value)) return pageOf(parseStrokes(value));
  if (!value || typeof value !== "object") return null;
  const { s, i, b, n } = value as Record<string, unknown>;
  return pageOf(parseStrokes(s), {
    items: parseItems(i),
    background: parseBackground(b),
    title: typeof n === "string" ? n.trim().slice(0, MAX_TITLE_CHARS) : undefined,
  });
}

/** Null for anything that is not a stored sheet; a bad stroke or item is dropped, not the sheet. */
export function parseSheet(raw: string | null): NoteSheet | null {
  if (raw === null || raw.length > MAX_STORED_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { v, current, paper, dark, pages } = value as Record<string, unknown>;
  if (v !== STORAGE_VERSION || !Array.isArray(pages) || pages.length === 0) return null;
  if (pages.length > MAX_PAGES) return null;
  const parsedPages: NotePage[] = [];
  for (const entry of pages) {
    const page = parsePage(entry);
    if (!page) return null;
    parsedPages.push(page);
  }
  return {
    pages: parsedPages,
    current: Number.isSafeInteger(current)
      ? Math.max(0, Math.min(parsedPages.length - 1, current as number))
      : 0,
    paper: PAPER_STYLES.find((style) => style === paper) ?? "lined",
    ...(dark === true ? { dark: true } : {}),
  };
}

export interface PdfJpegPage {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** PDF page width in points (A4 width); each page's height follows its image's aspect. */
const PDF_PAGE_WIDTH = 595.28;

/**
 * A minimal PDF with one JPEG per page. Pages take the image's shape at A4 width, or are `paper`
 * (in points) with the image as large as fits, centred at the top.
 */
export function buildJpegPdf(
  pages: ReadonlyArray<PdfJpegPage>,
  paper?: { readonly width: number; readonly height: number },
): Uint8Array {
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
    const sheetWidth = paper?.width ?? PDF_PAGE_WIDTH;
    const sheetHeight = paper?.height ?? (PDF_PAGE_WIDTH * page.height) / page.width;
    const fit = Math.min(sheetWidth / page.width, sheetHeight / page.height);
    const width = (page.width * fit).toFixed(2);
    const height = (page.height * fit).toFixed(2);
    const left = Number(((sheetWidth - page.width * fit) / 2).toFixed(2));
    const bottom = Number((sheetHeight - page.height * fit).toFixed(2));
    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sheetWidth.toFixed(2)} ${sheetHeight.toFixed(2)}] /Resources << /XObject << /Im0 ${pageId + 2} 0 R >> >> /Contents ${pageId + 1} 0 R >>`,
    );
    const content = `q ${width} 0 0 ${height} ${left} ${bottom} cm /Im0 Do Q`;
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
