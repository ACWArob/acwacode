import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  CopyPlusIcon,
  MessageSquarePlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { flushSync } from "react-dom";

import { LETTER_POINTS } from "@t3tools/shared/noteCheatSheet";
import { requestConfirmDialog } from "~/confirmDialog";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { useNoteSheetFullScreen } from "~/studyFocusMode";
import { Button } from "../ui/button";
import {
  canvasRatio,
  type Fingers,
  fingersOf,
  isDoubleTap,
  isTap,
  NOTE_ZOOM_MIN,
  type NoteView,
  pinchMayStart,
  pinchView,
  type Tap,
  wheelZoom,
  zoomView,
} from "./noteZoom.logic";
import { noteSheetSavePdf } from "../../state/noteSheets";
import { toastManager } from "../ui/toast";
import {
  addItems,
  addPage,
  adoptUnderTextBox,
  openBlankPage,
  pageHasContent,
  addPdfPages,
  appendPage,
  buildJpegPdf,
  clearPage,
  contentVerticalRange,
  currentPage,
  deletePage,
  erasedInkHashes,
  duplicateItems,
  duplicatePage,
  editContent,
  editItems,
  editPage,
  emptySheet,
  ERASER_RADIUS,
  eraseAt,
  goToPage,
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_WIDTH_FACTOR,
  inkedPageIndexes,
  isBlankSheet,
  itemAt,
  type ItemRect,
  MAX_PAGE_ITEMS,
  MAX_TEXT_CHARS,
  movePage,
  NOTE_COLORS,
  NOTE_SHEET_TYPED_NOTES_PROMPT,
  NOTE_WIDTHS,
  type NoteBackground,
  type NoteImageItem,
  type NotePage,
  type NoteItem,
  noteItemId,
  noteSheetPdfName,
  type NotePoint,
  type NoteSheet,
  type NoteStroke,
  type NoteTextItem,
  type NoteTool,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  type PageContent,
  type PageItems,
  type PageStrokes,
  pagesToAttach,
  pageShowsDark,
  type PaperStyle,
  paperGeometry,
  parseSheet,
  pointerDownAction,
  pointerDraws,
  redoPage,
  sameView,
  scaleItems,
  serializeSheet,
  setDarkPaper,
  sheetView,
  snapShape,
  snapToPaper,
  strokeWidthAt,
  TEXT_FONT_FAMILY,
  TEXT_LINE_HEIGHT,
  TEXT_SIZES,
  layoutTextItem,
  translateItems,
  undoPage,
  updateCurrentPage,
  upsertTextItem,
} from "./NoteSheet.logic";
import { approxMeasure, type MeasureText, type RichTextLayout } from "@t3tools/shared/noteMath";
import { drawMathOps, loadNoteMathFonts, noteMathFontsSettled } from "./noteMath";
import {
  boundsOf,
  cropRect,
  loopArea,
  duplicateStrokes,
  hitTestSelection,
  type LassoBounds,
  mergeBounds,
  rectsBounds,
  rectsInLasso,
  scaleStrokes,
  strokesInLasso,
  translateStrokes,
} from "./noteLasso.logic";
import { clampMove, movePress, pickAt } from "./noteMove.logic";
import {
  HIGHLIGHTER_INK,
  isUniformInk,
  PEN_INK,
  SIMULATED_START_PRESSURE,
  simulatedPressure,
  strokeOutline,
} from "./noteInk.logic";
import { isHoldGesture, recognizeShape, shapeToPoints } from "./noteShapes.logic";
import { displayInkColor, PAPER_COLORS } from "./noteDark.logic";
import {
  NotePageStrip,
  readPageStripOpen,
  type RenderThumbnail,
  writePageStripOpen,
} from "./NotePageStrip";
import { undoPageMove, sameStripEntries, stripEntries, thumbnailKey } from "./notePageStrip.logic";
import {
  clearNoteSheetJump,
  noteSheetJumpStep,
  type NoteSheetJumpRequest,
  useNoteSheetJump,
  takeNoteSheetBlankPage,
  useNoteSheetBlankPageRequest,
} from "../chat/noteSheetJump";
import { NotePdfImportButton } from "./NotePdfImportButton";
import { NoteSheetSearchButton } from "./NoteSheetSearchButton";
import { NoteStudyBar } from "./NoteStudyBar";
import { isTwoFingerTap, type TwoFingerTouch } from "./noteChrome.logic";
import {
  type NoteSheetAttachOptions,
  type NoteSheetAttachPages,
  ASK_SELECTION_PROMPT,
  CHEAT_SHEET_PROMPT,
  studyAttachesPage,
  studyPrompt,
  type StudyAction,
} from "./noteStudy.logic";
import { letterFrame, printWarning } from "./notePrint.logic";
import {
  type NoteClip,
  pasteClip,
  readNoteClip,
  setNoteClip,
  useNoteClip,
} from "./noteClipboard.logic";
import { useStableCallback } from "../../hooks/useStableCallback";
import { type NoteSheetCommand, registerNoteSheetCommands } from "./noteSheetCommands";
import {
  getNotePageBackground,
  renderNotePageThumbnailBackground,
  setNotePdfContext,
} from "./notePdfSource";
import { planPdfPages } from "./notePdfSource.logic";
import { isSheetWriterDevice, liveSnapshotDevice } from "./liveSnapshot.logic";
import { registerNoteSheetPageSource, sheetPageFingerprint } from "./noteSheetPageSource";
import { NoteAgentPagesDialog } from "./NoteAgentPagesDialog";
import { closeAgentPagesView, useAgentPagesView } from "./noteSheetAgentPages";
import { NoteSheetHistoryDialog } from "./NoteSheetHistoryDialog";
import { NoteSheetQuickStrip, NoteSheetToolbar } from "./NoteSheetToolbar";
import {
  putNoteSheetLiveSnapshot,
  saveNoteSheetPdfToProject,
  useNoteSheetSync,
} from "./useNoteSheetSync";

const HIGHLIGHTER_ALPHA = 0.35;
const SAVE_IDLE_MS = 400;
const LIVE_SNAPSHOT_IDLE_MS = 1_000;
/** Only the iPad writes the sheet; on any other device it is read-only. */
const sheetWriterDevice = () => isSheetWriterDevice(navigator.userAgent, navigator.maxTouchPoints);
/** How long Check or Refresh waits for the server's newest page before using the one shown. */
const FRESH_PAGE_TIMEOUT_MS = 4_000;
/** The Sync button waits this long for the save and the load before saying the server is slow. */
const SYNC_NOW_TIMEOUT_MS = 10_000;
const EXPORT_PADDING = 48;
const PDF_SCALE = 2;
const HOLD_MS = 450;
const HOLD_RADIUS = 6;
const LASSO_COLOR = "#2563eb";
const SELECTION_PADDING = 12;
/** Touch radius of the selection's resize handle, in CSS pixels. */
const SELECTION_HANDLE_PX = 22;
const DUPLICATE_OFFSET = 32;
/** A lasso shorter than this (page units) is a tap, which selects the item under it. */
const TAP_DISTANCE = 10;
/** How close the move tool's press must be to ink, in CSS pixels. */
const MOVE_REACH_PX = { touch: 18, precise: 10 };
const MOVE_SLOP_PX = 6;
const TEXT_DEFAULT_WIDTH = 640;
const TEXT_MIN_WIDTH = 200;
const TEXT_MARGIN = 40;
const AGENT_MARK_GAP = 14;
const AGENT_MARK_WIDTH = 4;
/** Tried in order until the encoded image fits in the stored sheet. */
const IMAGE_ENCODINGS: ReadonlyArray<readonly [maxSide: number, quality: number]> = [
  [1600, 0.8],
  [1200, 0.7],
  [800, 0.6],
];
const MAX_CACHED_IMAGES = 48;
/** How long a trackpad pinch rests before the ink is redrawn sharp. */
const ZOOM_IDLE_MS = 160;
/** How long the pen rests before the current page's thumbnail is redrawn. */
const STRIP_IDLE_MS = 900;

// Palm rejection holds for the rest of the tab's life once a pen touches any sheet.
let penSeen = false;
const markPenSeen = () => {
  penSeen = true;
};

const storageKey = (threadKey: string) => `kotrai:note-sheet:v1:${threadKey}`;

function loadSheet(threadKey: string): NoteSheet {
  try {
    return parseSheet(window.localStorage.getItem(storageKey(threadKey))) ?? emptySheet();
  } catch {
    return emptySheet();
  }
}

/** Returns the text it stored, so sync reuses it; null when the sheet is too large to store. */
function saveSheet(threadKey: string, sheet: NoteSheet): string | null {
  const text = serializeSheet(sheet);
  try {
    if (text !== null) window.localStorage.setItem(storageKey(threadKey), text);
  } catch {
    // Storage full or unavailable: the notes stay in memory (and sync) for this visit.
  }
  return text;
}

const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

/** A closed outline smoothed with quadratic curves through the midpoints of its vertices. */
function outlinePath(flat: ReadonlyArray<number>): Path2D {
  const path = new Path2D();
  const count = flat.length / 2;
  if (count < 3) return path;
  const at = (index: number) => {
    const k = (index % count) * 2;
    return { x: flat[k]!, y: flat[k + 1]! };
  };
  const start = mid(at(0), at(1));
  path.moveTo(start.x, start.y);
  for (let index = 1; index <= count; index++) {
    const control = at(index);
    const end = mid(control, at(index + 1));
    path.quadraticCurveTo(control.x, control.y, end.x, end.y);
  }
  path.closePath();
  return path;
}

/** The smoothed centreline of a uniform stroke, stroked at one width. */
function centrelinePath(points: ReadonlyArray<NotePoint>): Path2D {
  const path = new Path2D();
  const last = points.length - 1;
  path.moveTo(points[0]!.x, points[0]!.y);
  for (let k = 1; k < last; k++) {
    const end = mid(points[k]!, points[k + 1]!);
    path.quadraticCurveTo(points[k]!.x, points[k]!.y, end.x, end.y);
  }
  path.lineTo(points[last]!.x + (last === 0 ? 0.01 : 0), points[last]!.y);
  return path;
}

interface InkShape {
  readonly path: Path2D;
  /** Null for a filled outline; otherwise the line width the centreline is stroked at. */
  readonly lineWidth: number | null;
}

/**
 * Pen strokes with varying pressure fill a tapered outline; uniform ones (line tool, snapped
 * shapes, agent pages) stay crisp lines; highlighters fill a smoothed, even outline.
 */
function inkShape(stroke: NoteStroke): InkShape {
  if (stroke.tool === "highlighter") {
    return {
      path: outlinePath(strokeOutline(stroke.points, { size: stroke.width, ...HIGHLIGHTER_INK })),
      lineWidth: null,
    };
  }
  if (isUniformInk(stroke.points)) {
    return {
      path: centrelinePath(stroke.points),
      lineWidth: strokeWidthAt(stroke, stroke.points[0]!.p),
    };
  }
  return {
    path: outlinePath(strokeOutline(stroke.points, { size: stroke.width, ...PEN_INK })),
    lineWidth: null,
  };
}

// Committed strokes are immutable, so their outlines are built once per stroke object.
const inkShapes = new WeakMap<NoteStroke, InkShape>();

function cachedInkShape(stroke: NoteStroke): InkShape {
  const cached = inkShapes.get(stroke);
  if (cached) return cached;
  const shape = inkShape(stroke);
  inkShapes.set(stroke, shape);
  return shape;
}

/** `live` strokes are still growing, so their outline is rebuilt instead of cached. */
function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: NoteStroke,
  dark: boolean,
  live = false,
): void {
  const shape = live ? inkShape(stroke) : cachedInkShape(stroke);
  const color = displayInkColor(stroke.color, dark);
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  // A live highlighter is shown through its canvas's opacity instead.
  if (stroke.tool === "highlighter" && !live) ctx.globalAlpha = HIGHLIGHTER_ALPHA;
  if (shape.lineWidth === null) {
    ctx.fill(shape.path);
  } else {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = shape.lineWidth;
    ctx.stroke(shape.path);
  }
  ctx.restore();
}

function drawPaper(
  ctx: CanvasRenderingContext2D,
  paper: PaperStyle,
  top: number,
  bottom: number,
  dark: boolean,
) {
  const geometry = paperGeometry(paper);
  if (geometry.kind === "blank") return;
  const colors = dark ? PAPER_COLORS.dark : PAPER_COLORS.light;
  const { step } = geometry;
  const firstRow = Math.max(step, Math.ceil(top / step) * step);
  ctx.save();
  if (geometry.kind === "dots") {
    ctx.fillStyle = colors.rule;
    ctx.beginPath();
    for (let y = firstRow; y < bottom; y += step) {
      for (let x = step; x < PAGE_WIDTH; x += step) {
        ctx.moveTo(x + 2.5, y);
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
    return;
  }
  const left = geometry.kind === "ruled" ? geometry.left : 0;
  const rowsEnd = geometry.kind === "ruled" ? Math.min(bottom, geometry.bottom) : bottom;
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = geometry.kind === "grid" ? colors.grid : colors.rule;
  ctx.beginPath();
  for (let y = firstRow; y < rowsEnd; y += step) {
    ctx.moveTo(left, y);
    ctx.lineTo(PAGE_WIDTH, y);
  }
  if (geometry.kind === "grid") {
    for (let x = step; x < PAGE_WIDTH; x += step) {
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
    }
  }
  ctx.stroke();
  if (geometry.kind === "ruled" && geometry.cornell) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.margin;
    ctx.beginPath();
    ctx.moveTo(geometry.left, 0);
    ctx.lineTo(geometry.left, geometry.bottom);
    ctx.moveTo(0, geometry.bottom);
    ctx.lineTo(PAGE_WIDTH, geometry.bottom);
    ctx.stroke();
  }
  ctx.restore();
}

/** A canvas context drawing in page units, on a canvas as wide as the page. */
function canvasContext(canvas: HTMLCanvasElement | null) {
  const ctx = canvas?.getContext("2d");
  if (!ctx) return null;
  const ratio = canvas!.width / PAGE_WIDTH;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

let measureContext: CanvasRenderingContext2D | null = null;

const canvasMeasure: MeasureText = (text, font) => {
  measureContext ??= document.createElement("canvas").getContext("2d");
  const ctx = measureContext;
  if (!ctx) return approxMeasure(text, font);
  if (ctx.font !== font) ctx.font = font;
  return ctx.measureText(text).width;
};

const MAX_CACHED_LAYOUTS = 600;
// Keyed by size, width and text, so moved and re-synced copies of an item reuse the layout.
const textLayouts = new Map<string, RichTextLayout>();

/** A text item's layout with real canvas widths; cleared once the math fonts change metrics. */
function textLayout(item: NoteTextItem): RichTextLayout {
  const key = `${item.size}|${item.width}|${item.text}`;
  const cached = textLayouts.get(key);
  if (cached) return cached;
  const layout = layoutTextItem(item, canvasMeasure);
  textLayouts.set(key, layout);
  if (textLayouts.size > MAX_CACHED_LAYOUTS) {
    textLayouts.delete(textLayouts.keys().next().value as string);
  }
  return layout;
}

const pageHasText = (items: PageItems) => items.some((item) => item.kind === "text");

/** Loads the text and math fonts when a page first needs them; null when there is nothing to wait for. */
function mathFontsFor(items: PageItems): Promise<void> | null {
  if (noteMathFontsSettled() || !pageHasText(items)) return null;
  return loadNoteMathFonts().then(() => textLayouts.clear());
}

const itemRect = (item: NoteItem): ItemRect => ({
  id: item.id,
  x: item.x,
  y: item.y,
  width: item.width,
  height: item.kind === "text" ? textLayout(item).height : item.height,
});

const itemRects = (items: PageItems): ItemRect[] => items.map(itemRect);

// Keyed by the data URL; the same string instance comes back from the sheet, so lookups are cheap.
const imageElements = new Map<string, HTMLImageElement>();

function imageElement(src: string): HTMLImageElement {
  const cached = imageElements.get(src);
  if (cached) return cached;
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  imageElements.set(src, image);
  if (imageElements.size > MAX_CACHED_IMAGES) {
    imageElements.delete(imageElements.keys().next().value as string);
  }
  return image;
}

const readyImage = (src: string): HTMLImageElement | null => {
  const image = imageElement(src);
  return image.complete && image.naturalWidth > 0 ? image : null;
};

const loadImage = (src: string): Promise<HTMLImageElement | null> => {
  const image = imageElement(src);
  return image.decode().then(
    () => image,
    () => null,
  );
};

/** Full page width, height from the bitmap's aspect, centred vertically when shorter. */
function drawBackground(ctx: CanvasRenderingContext2D, bitmap: ImageBitmap): void {
  if (bitmap.width === 0 || bitmap.height === 0) return;
  const height = (PAGE_WIDTH * bitmap.height) / bitmap.width;
  ctx.drawImage(bitmap, 0, Math.max(0, (PAGE_HEIGHT - height) / 2), PAGE_WIDTH, height);
}

function drawTextItem(ctx: CanvasRenderingContext2D, item: NoteTextItem, dark: boolean): void {
  const layout = textLayout(item);
  const color = displayInkColor(item.color, dark);
  drawMathOps(ctx, layout.ops, item.x, item.y, color);
  if (item.author === "agent") {
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(item.x - AGENT_MARK_GAP, item.y, AGENT_MARK_WIDTH, layout.height);
    ctx.restore();
  }
}

interface DrawablePage extends PageContent {
  readonly background?: NoteBackground | undefined;
}

interface DrawOptions {
  /** Null skips the paper (a floating selection). */
  readonly paper: PaperStyle | null;
  /** Dark paper with display ink colours; exports always pass false. */
  readonly dark: boolean;
  readonly top: number;
  readonly bottom: number;
  readonly background: ImageBitmap | null;
  readonly image: (src: string) => CanvasImageSource | null;
  readonly hidden?: ReadonlySet<string> | undefined;
}

/** Paper (or the PDF background), then images, ink, and text on top. */
function drawPageContent(ctx: CanvasRenderingContext2D, page: DrawablePage, options: DrawOptions) {
  if (page.background) {
    if (options.background) drawBackground(ctx, options.background);
  } else if (options.paper) {
    drawPaper(ctx, options.paper, options.top, options.bottom, options.dark);
  }
  const hidden = options.hidden;
  for (const item of page.items) {
    if (item.kind !== "image" || hidden?.has(item.id)) continue;
    const image = options.image(item.src);
    if (image) ctx.drawImage(image, item.x, item.y, item.width, item.height);
  }
  for (const stroke of page.strokes) drawStroke(ctx, stroke, options.dark);
  for (const item of page.items) {
    if (item.kind === "text" && !hidden?.has(item.id)) drawTextItem(ctx, item, options.dark);
  }
}

interface PaintView {
  /** Strokes to show instead of the page's (mid-erase, or with a selection lifted off). */
  readonly strokes?: PageStrokes;
  readonly hidden?: ReadonlySet<string>;
}

function paintPage(
  canvas: HTMLCanvasElement | null,
  sheet: NoteSheet,
  view: PaintView,
  background: ImageBitmap | null,
): void {
  const ctx = canvasContext(canvas);
  if (!ctx) return;
  const page = currentPage(sheet);
  ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  drawPageContent(
    ctx,
    { ...page, strokes: view.strokes ?? page.strokes },
    {
      paper: sheet.paper,
      dark: pageShowsDark(sheet, page),
      top: 0,
      bottom: PAGE_HEIGHT,
      background,
      image: readyImage,
      hidden: view.hidden,
    },
  );
}

interface PageRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const FULL_PAGE: PageRegion = { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT };

interface RenderLook {
  readonly dark: boolean;
  /** A strip thumbnail, whose PDF background is rendered apart from the open page's cache. */
  readonly thumbnail: boolean;
}

/**
 * Exports (chat attachments, copies, the PDF) always use this: models and printers read dark ink
 * on light paper best, so they get light paper and the stored colours even on dark paper.
 */
const EXPORT_LOOK: RenderLook = { dark: false, thumbnail: false };

/** A page (or a region of it) at `scale` pixels per unit. */
async function renderPage(
  page: DrawablePage,
  paper: PaperStyle,
  scale: number,
  region: PageRegion,
  look: RenderLook,
): Promise<HTMLCanvasElement> {
  const { dark } = look;
  const images = new Map<string, HTMLImageElement | null>();
  await mathFontsFor(page.items);
  await Promise.all(
    page.items.flatMap((item) =>
      item.kind === "image"
        ? [loadImage(item.src).then((image) => void images.set(item.src, image))]
        : [],
    ),
  );
  const backgroundWidth = Math.round(PAGE_WIDTH * scale);
  const background = !page.background
    ? null
    : look.thumbnail
      ? await renderNotePageThumbnailBackground(page.background, backgroundWidth)
      : await getNotePageBackground(page.background, backgroundWidth);
  // A cached bitmap is shared and may be closed later, so it is drawn before anything else awaits.
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.width * scale));
  canvas.height = Math.max(1, Math.round(region.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  ctx.fillStyle = dark ? PAPER_COLORS.dark.page : PAPER_COLORS.light.page;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -region.x * scale, -region.y * scale);
  drawPageContent(ctx, page, {
    paper,
    dark,
    top: region.y,
    bottom: region.y + region.height,
    background,
    image: (src) => images.get(src) ?? null,
  });
  if (look.thumbnail) background?.close();
  return canvas;
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        if (blob) resolve(blob);
        else reject(new Error("Could not render the page."));
      },
      type,
      quality,
    );
  });
}

/** The rows with ink or items, padded; a page with a PDF background is always whole. */
function contentRegion(page: DrawablePage): PageRegion {
  if (page.background) return FULL_PAGE;
  const range = contentVerticalRange(page.strokes, itemRects(page.items), EXPORT_PADDING);
  if (!range) return FULL_PAGE;
  return { x: 0, y: range.top, width: PAGE_WIDTH, height: range.bottom - range.top };
}

/** The page cropped to its content (or to `region`), as attached to the chat and copied. */
const pagePng = async (page: DrawablePage, paper: PaperStyle, region = contentRegion(page)) =>
  canvasBlob(await renderPage(page, paper, 1, region, EXPORT_LOOK), "image/png");

const renderAgentPage = (page: NotePage, paper: PaperStyle) => pagePng(page, paper);

export async function pageFile(sheet: NoteSheet, index: number): Promise<File> {
  const blob = await pagePng(sheet.pages[index]!, sheet.paper);
  return new File([blob], `notes-page-${index + 1}.png`, { type: "image/png" });
}

async function renderSheetPdf(sheet: NoteSheet): Promise<Uint8Array> {
  const pages = [];
  for (const index of inkedPageIndexes(sheet)) {
    const canvas = await renderPage(
      sheet.pages[index]!,
      sheet.paper,
      PDF_SCALE,
      FULL_PAGE,
      EXPORT_LOOK,
    );
    const size = { width: canvas.width, height: canvas.height };
    const blob = await canvasBlob(canvas, "image/jpeg", 0.9);
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), ...size });
  }
  return buildJpegPdf(pages);
}

/** One page on US letter, without the paper's rules behind the text. */
async function renderLetterPdf(page: NotePage, height: number): Promise<Uint8Array> {
  const region = { x: 0, y: 0, width: PAGE_WIDTH, height };
  // The bar that marks agent text on screen only wastes ink and margin on paper.
  const items = page.items.map((item) =>
    item.kind === "text" ? { ...item, author: "me" as const } : item,
  );
  const canvas = await renderPage({ ...page, items }, "blank", PDF_SCALE, region, EXPORT_LOOK);
  const size = { width: canvas.width, height: canvas.height };
  const blob = await canvasBlob(canvas, "image/jpeg", 0.92);
  return buildJpegPdf([{ jpeg: new Uint8Array(await blob.arrayBuffer()), ...size }], LETTER_POINTS);
}

/** Downscales and JPEG-encodes an image (on white, since JPEG has no transparency). */
async function encodeImage(file: Blob, maxSide: number, quality: number) {
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * ratio));
    const height = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const src = canvas.toDataURL("image/jpeg", quality);
    canvas.width = 0;
    canvas.height = 0;
    if (!src.startsWith("data:image/jpeg;base64,")) throw new Error("Could not encode the image.");
    return { src, width, height };
  } finally {
    bitmap.close();
  }
}

function downloadPdf(pdf: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([pdf.buffer as ArrayBuffer], { type: "application/pdf" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  // Safari reads the blob after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function confirmed(message: string): Promise<boolean> {
  return (
    (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
  );
}

interface EraseGesture {
  kind: "erase";
  pointerId: number;
  before: PageStrokes;
  strokes: PageStrokes;
}

type LiveStroke = NoteStroke & { points: NotePoint[] };

interface DrawGesture {
  kind: "draw";
  pointerId: number;
  stroke: LiveStroke;
  /** Mouse and finger have no pressure, so it is simulated from speed and stored in the points. */
  simulate: boolean;
  lastTime: number;
  samples: Array<{ x: number; y: number; t: number }>;
  /** Where the pending shape-snap timer was armed; null when none is pending. */
  holdAnchor: NotePoint | null;
  shaped: boolean;
}

interface Selection {
  readonly indexes: ReadonlyArray<number>;
  readonly itemIds: ReadonlyArray<string>;
  readonly bounds: LassoBounds;
  /** A circled area with nothing movable in it, such as part of a PDF slide; only for asking. */
  readonly area?: true;
}

interface TransformGesture {
  kind: "transform";
  pointerId: number;
  mode: "move" | "scale";
  selection: Selection;
  start: NotePoint;
  /** The selection pre-rendered at live-canvas resolution, blitted while dragging. */
  float: HTMLCanvasElement;
  dx: number;
  dy: number;
  factor: number;
  /** A move waits for this much travel (page units), so a tap only selects. */
  slop: number;
}

type Gesture =
  | DrawGesture
  | EraseGesture
  | { kind: "line"; pointerId: number; stroke: LiveStroke }
  | { kind: "lasso"; pointerId: number; path: NotePoint[]; length: number }
  | { kind: "text"; pointerId: number; start: NotePoint }
  | TransformGesture
  | ScrollGesture;

interface ScrollGesture {
  kind: "scroll";
  pointerId: number;
  start: { readonly x: number; readonly y: number };
  startedAt: number;
  last: { x: number; y: number };
}

/** Two fingers moving the page, measured against how things stood when the second landed. */
interface Pinch {
  readonly ids: readonly [number, number];
  readonly view: NoteView;
  readonly start: Fingers;
}

const scrollGesture = (event: {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly timeStamp: number;
}): ScrollGesture => {
  const at = { x: event.clientX, y: event.clientY };
  const { pointerId, timeStamp: startedAt } = event;
  return { kind: "scroll", pointerId, start: at, startedAt, last: { ...at } };
};

/** Selection bounds padded past the strokes' ink and the items' boxes; null when empty. */
function selectionOf(
  page: PageContent,
  indexes: ReadonlyArray<number>,
  itemIds: ReadonlyArray<string>,
): Selection | null {
  const chosen = indexes.map((index) => page.strokes[index]!);
  const ink = boundsOf(chosen);
  const inkPad = SELECTION_PADDING + Math.max(0, ...chosen.map((stroke) => stroke.width)) / 2;
  const wanted = new Set(itemIds);
  const rects = itemRects(page.items.filter((item) => wanted.has(item.id)));
  const boxes = rectsBounds(rects);
  const pad = (bounds: LassoBounds | null, by: number) =>
    bounds && {
      minX: bounds.minX - by,
      minY: bounds.minY - by,
      maxX: bounds.maxX + by,
      maxY: bounds.maxY + by,
    };
  const bounds = mergeBounds(pad(ink, inkPad), pad(boxes, SELECTION_PADDING));
  if (!bounds) return null;
  return { indexes, itemIds: rects.map((rect) => rect.id), bounds };
}

const selectedItems = (page: PageContent, selection: Selection | null): NoteItem[] => {
  const ids = new Set(selection?.itemIds ?? []);
  return page.items.filter((item) => ids.has(item.id));
};

const percent = (value: number, total: number) => `${(value / total) * 100}%`;

function fitTextarea(textarea: HTMLTextAreaElement): void {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

/** A paged handwriting sheet in the right panel; its pages can go to the chat or a PDF. */
export function NoteSheetPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
  readonly threadTitle: string;
  readonly onAttachPages: NoteSheetAttachPages;
}) {
  const { threadKey } = props;
  const [initialSheet] = useState(() => loadSheet(threadKey));
  const [serialized, setSerialized] = useState(() => serializeSheet(initialSheet));
  const canSavePdfToProject = useAtomValue(
    noteSheetSavePdf.permissionAtom(props.threadRef.environmentId),
  );
  const sheetRef = useRef(initialSheet);
  const [view, setView] = useState(() => sheetView(initialSheet));
  const [tool, setTool] = useState<NoteTool>("pen");
  const [colorIndex, setColorIndex] = useState(0);
  const [widthIndex, setWidthIndex] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncResult, setSyncResult] = useState<"synced" | "timeout" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const agentPagesAt = useAgentPagesView(threadKey);
  const fullScreen = useNoteSheetFullScreen();
  // Full screen: the Pencil tucks the toolbar into a slim strip of pen, eraser and pages.
  const [toolsTucked, setToolsTucked] = useState(false);
  if (!fullScreen && toolsTucked) setToolsTucked(false);
  const twoFingerRef = useRef<{
    readonly start: ReadonlyMap<number, { readonly x: number; readonly y: number }>;
    touch: TwoFingerTouch;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scaleRef = useRef(1);
  const gestureRef = useRef<Gesture | null>(null);
  const gesturePointerTypeRef = useRef("");
  const saveTimerRef = useRef<number | null>(null);
  const userEditRef = useRef(false);
  // Ink this device erased, by hash, until the sync engine takes it with the next document.
  const erasedRef = useRef<string[]>([]);
  const liveSnapshotTimerRef = useRef<number | null>(null);
  const liveSnapshotSendingRef = useRef<Promise<void>>(Promise.resolve());
  const readOnlyToldRef = useRef(false);
  const syncNoteTimerRef = useRef<number | null>(null);
  const writtenRef = useRef(serialized);
  const holdTimerRef = useRef<number | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(NOTE_ZOOM_MIN);
  const [zoomPercent, setZoomPercent] = useState(100);
  const clip = useNoteClip();
  const touchesRef = useRef(new Map<number, { x: number; y: number }>());
  const firstTouchAtRef = useRef(0);
  const pinchRef = useRef<Pinch | null>(null);
  const lastTapRef = useRef<Tap | null>(null);
  const penAtRef = useRef(Number.NEGATIVE_INFINITY);
  const paintedBackgroundRef = useRef<{
    readonly source: NotePage["background"];
    readonly background: ImageBitmap;
  } | null>(null);
  const selectionRef = useRef<Selection | null>(null);
  const paintTokenRef = useRef(0);
  const editingRef = useRef<NoteTextItem | null>(null);
  const [editing, setEditingState] = useState<NoteTextItem | null>(null);
  const [selection, setSelectionState] = useState<Selection | null>(null);
  const [transforming, setTransforming] = useState(false);
  const [stripOpen, setStripOpen] = useState(readPageStripOpen);
  const stripOpenRef = useRef(stripOpen);
  const stripTimerRef = useRef<number | null>(null);
  const [strip, setStrip] = useState(() => (stripOpen ? stripEntries(initialSheet) : []));

  const setSelection = (next: Selection | null) => {
    selectionRef.current = next;
    setSelectionState(next);
  };

  const setEditing = (next: NoteTextItem | null) => {
    editingRef.current = next;
    setEditingState(next);
  };

  const stopHoldTimer = () => {
    if (holdTimerRef.current === null) return;
    window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
  };

  /**
   * Paints the page at once, then again when its PDF background or images are ready (cached ones
   * resolve before the next frame). A newer redraw or a page change drops the late repaint.
   */
  const redrawInk = (paintView: PaintView = {}) => {
    const token = ++paintTokenRef.current;
    const editingId = editingRef.current?.id;
    const shown: PaintView = editingId
      ? { ...paintView, hidden: new Set([...(paintView.hidden ?? []), editingId]) }
      : paintView;
    const page = currentPage(sheetRef.current);
    const paint = (background: ImageBitmap | null) => {
      if (background) paintedBackgroundRef.current = { source: page.background, background };
      paintPage(inkRef.current, sheetRef.current, shown, background);
    };
    // The same PDF page at its old size stands in until the new one renders; a closed one is 0 wide.
    const painted = paintedBackgroundRef.current;
    paint(
      painted && painted.source === page.background && painted.background.width > 0
        ? painted.background
        : null,
    );
    // One repaint once math fonts arrive; a newer redraw supersedes it.
    void mathFontsFor(page.items)?.then(() => {
      if (paintTokenRef.current === token) redrawInk(paintView);
    });
    const pendingImages = page.items.flatMap((item) =>
      item.kind === "image" && !readyImage(item.src) ? [loadImage(item.src)] : [],
    );
    if (!page.background && pendingImages.length === 0) return;
    const widthPx = inkRef.current?.width ?? 0;
    void Promise.all([
      page.background ? getNotePageBackground(page.background, widthPx) : null,
      Promise.all(pendingImages),
    ]).then(([background]) => {
      if (paintTokenRef.current !== token) return;
      if (currentPage(sheetRef.current).background !== page.background) return;
      paint(background);
    });
  };

  const clearLive = () => {
    canvasContext(liveRef.current)?.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  };

  /** Stretches the page to the panel's width times the zoom, leaving the canvases as they are. */
  const sizePage = () => {
    const scroller = scrollerRef.current;
    const page = pageRef.current;
    if (!scroller || !page || scroller.clientWidth === 0) return;
    const width = scroller.clientWidth * zoomRef.current;
    scaleRef.current = width / PAGE_WIDTH;
    page.style.width = `${width}px`;
    page.style.height = `${PAGE_HEIGHT * scaleRef.current}px`;
  };

  /** Resizes the canvases to the page as it now stands and redraws the ink sharp. */
  const sharpenPage = () => {
    const width = PAGE_WIDTH * scaleRef.current;
    const height = PAGE_HEIGHT * scaleRef.current;
    const ratio = canvasRatio(width, height, window.devicePixelRatio);
    for (const canvas of [inkRef.current, liveRef.current]) {
      if (!canvas) continue;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    setZoomPercent(Math.round(zoomRef.current * 100));
    redrawInk();
  };

  const readViewport = (): NoteView => ({
    zoom: zoomRef.current,
    left: scrollerRef.current?.scrollLeft ?? 0,
    top: scrollerRef.current?.scrollTop ?? 0,
  });

  const showViewport = (next: NoteView) => {
    zoomRef.current = next.zoom;
    sizePage();
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollLeft = next.left;
    scroller.scrollTop = next.top;
  };

  /** A point on screen, measured from the scroller's corner. */
  const scrollerPoint = (at: { readonly clientX: number; readonly clientY: number }) => {
    const rect = scrollerRef.current!.getBoundingClientRect();
    return { x: at.clientX - rect.left, y: at.clientY - rect.top };
  };

  const fitPage = (focus?: { readonly x: number; readonly y: number }) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const middle = { x: scroller.clientWidth / 2, y: scroller.clientHeight / 2 };
    showViewport(zoomView(readViewport(), NOTE_ZOOM_MIN, focus ?? middle));
    sharpenPage();
  };

  const redrawAfterResize = useEffectEvent(() => {
    sizePage();
    sharpenPage();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the canvases to the panel width and redraws when the panel is resized
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let width = 0;
    const resize = () => {
      if (scroller.clientWidth === width || scroller.clientWidth === 0) return;
      width = scroller.clientWidth;
      redrawAfterResize();
    };
    resize();
    return observeResize(scroller, resize);
  }, []);

  const zoomAt = useEffectEvent((zoom: number, at: MouseEvent) => {
    showViewport(zoomView(readViewport(), zoom, scrollerPoint(at)));
  });
  // Resizing the canvases mid-gesture would paint over what the gesture has on screen.
  const sharpenAfterZoom = useEffectEvent(() => {
    if (gestureRef.current) return false;
    sharpenPage();
    return true;
  });
  const currentZoom = useEffectEvent(() => zoomRef.current);
  const touchesDown = useEffectEvent(() => touchesRef.current.size);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a trackpad pinch arrives only as native wheel (or Safari gesture) events, which must be non-passive to stop the browser zooming
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let timer: number | null = null;
    const sharpenLater = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (!sharpenAfterZoom()) sharpenLater();
      }, ZOOM_IDLE_MS);
    };
    const zoomTo = (zoom: number, at: MouseEvent) => {
      zoomAt(zoom, at);
      sharpenLater();
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomTo(wheelZoom(currentZoom(), event.deltaY), event);
    };
    let base = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      base = currentZoom();
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      // Fingers on the screen already pinch through their pointer events.
      if (touchesDown() > 0) return;
      const gesture = event as MouseEvent & { readonly scale: number };
      zoomTo(base * gesture.scale, gesture);
    };
    const options = { passive: false } as const;
    scroller.addEventListener("wheel", onWheel, options);
    scroller.addEventListener("gesturestart", onGestureStart, options);
    scroller.addEventListener("gesturechange", onGestureChange, options);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("gesturestart", onGestureStart);
      scroller.removeEventListener("gesturechange", onGestureChange);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- iPadOS starts text selection and the magnifier from touch events that pointer handlers cannot cancel; only non-passive native listeners can
  useEffect(() => {
    const root = rootRef.current;
    const canvas = liveRef.current;
    if (!root || !canvas) return;
    const cancel = (event: Event) => event.preventDefault();
    const cancelSelection = (event: Event) => {
      if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
    };
    const options = { passive: false } as const;
    canvas.addEventListener("touchstart", cancel, options);
    canvas.addEventListener("touchmove", cancel, options);
    root.addEventListener("selectstart", cancelSelection);
    return () => {
      canvas.removeEventListener("touchstart", cancel);
      canvas.removeEventListener("touchmove", cancel);
      root.removeEventListener("selectstart", cancelSelection);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the module-level PDF background cache which thread's project the background paths are relative to
  useEffect(() => {
    setNotePdfContext(props.threadRef);
    return () => setNotePdfContext(null);
  }, [props.threadRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending shape-snap and thumbnail timers when the panel unmounts
  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (stripTimerRef.current !== null) window.clearTimeout(stripTimerRef.current);
    },
    [],
  );

  const refreshStrip = () => {
    if (stripTimerRef.current !== null) window.clearTimeout(stripTimerRef.current);
    stripTimerRef.current = null;
    if (!stripOpenRef.current) return;
    const next = stripEntries(sheetRef.current);
    setStrip((current) => (sameStripEntries(current, next) ? current : next));
  };

  /** Ink waits until the pen rests, so only the edited page's thumbnail redraws, and only once. */
  const scheduleStrip = (afterIdle: boolean) => {
    if (!stripOpenRef.current) return;
    if (!afterIdle) {
      refreshStrip();
      return;
    }
    if (stripTimerRef.current !== null) window.clearTimeout(stripTimerRef.current);
    stripTimerRef.current = window.setTimeout(refreshStrip, STRIP_IDLE_MS);
  };

  const renderThumbnail: RenderThumbnail = async (index, widthPx) => {
    const sheet = sheetRef.current;
    const page = sheet.pages[index];
    if (!page) return null;
    const key = thumbnailKey(sheet, page);
    const canvas = await renderPage(page, sheet.paper, widthPx / PAGE_WIDTH, FULL_PAGE, {
      dark: pageShowsDark(sheet, page),
      thumbnail: true,
    });
    const image = await createImageBitmap(canvas).catch(() => null);
    canvas.width = 0;
    canvas.height = 0;
    return image && { key, image };
  };

  const writeSheet = () => {
    const text = saveSheet(threadKey, sheetRef.current);
    // An edit undone before it was written leaves nothing for this device to save.
    if (text === writtenRef.current) userEditRef.current = false;
    writtenRef.current = text;
    setSerialized(text);
    return text;
  };

  /** Writes a save that ink deferred; undefined when nothing was pending. */
  const flushSave = (): string | null | undefined => {
    if (saveTimerRef.current === null) return undefined;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    return writeSheet();
  };

  /**
   * `deferSave` (strokes and erasing) leaves serializing, storage and sync until the pen has
   * rested, so quick strokes do not wait on them; sync takes a pending save before it reloads.
   */
  /** Only a device that wrote here sends what it shows, so a viewer never replaces the writer's page. */
  const sendLiveSnapshot = () => {
    const sheet = sheetRef.current;
    const device = liveSnapshotDevice(navigator.userAgent, navigator.maxTouchPoints);
    const sending = pageFile(sheet, sheet.current)
      .then((file) => putNoteSheetLiveSnapshot(props.threadRef, sheet.current, device, file))
      .catch(() => undefined);
    liveSnapshotSendingRef.current = sending;
    return sending;
  };
  const scheduleLiveSnapshot = () => {
    if (liveSnapshotTimerRef.current !== null) window.clearTimeout(liveSnapshotTimerRef.current);
    liveSnapshotTimerRef.current = window.setTimeout(() => {
      liveSnapshotTimerRef.current = null;
      void sendLiveSnapshot();
    }, LIVE_SNAPSHOT_IDLE_MS);
  };
  /** Sends a live page still waiting for the pen to rest now, so Check sees the newest ink. */
  const flushLiveSnapshot = () => {
    if (liveSnapshotTimerRef.current === null) return liveSnapshotSendingRef.current;
    window.clearTimeout(liveSnapshotTimerRef.current);
    liveSnapshotTimerRef.current = null;
    return sendLiveSnapshot();
  };

  const sendOpeningSnapshot = useEffectEvent(() => {
    if (sheetWriterDevice()) {
      scheduleLiveSnapshot();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the page a pen device opens on, so Check works before any new ink
  useEffect(() => sendOpeningSnapshot(), []);

  const commit = (next: NoteSheet, redraw: boolean, deferSave = false, remote = false) => {
    const previous = sheetRef.current;
    if (next === previous) return;
    const contentEdit = next.pages !== previous.pages || next.paper !== previous.paper;
    // Adam's rule: only the iPad changes the sheet. Here it only reads: page turns and views.
    if (!remote && contentEdit && !sheetWriterDevice()) {
      clearLive();
      redrawInk();
      if (!readOnlyToldRef.current) {
        readOnlyToldRef.current = true;
        toastManager.add({
          type: "info",
          title: "Write on the iPad",
          description: "The iPad is the only device that changes this sheet. Here it is read-only.",
        });
      }
      return;
    }
    if (!remote && contentEdit) {
      userEditRef.current = true;
      erasedRef.current.push(...erasedInkHashes(previous, next));
    }
    // A page turn or undo from the other hand would leave the drag holding the wrong strokes.
    if (gestureRef.current?.kind === "transform") abandonGesture();
    if (selectionRef.current) setSelection(null);
    sheetRef.current = next;
    if (!remote && sheetWriterDevice() && (contentEdit || next.current !== previous.current)) {
      scheduleLiveSnapshot();
    }
    const nextView = sheetView(next);
    setView((current) => (sameView(current, nextView) ? current : nextView));
    scheduleStrip(deferSave);
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    if (deferSave) {
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        writeSheet();
      }, SAVE_IDLE_MS);
    } else {
      writeSheet();
    }
    if (!redraw) return;
    redrawInk();
    // Moving the current page changes its index but not the page, which keeps its scroll.
    const turned = next.current !== previous.current && currentPage(next) !== currentPage(previous);
    if (turned) scrollerRef.current?.scrollTo(0, 0);
  };

  /** Drops an in-progress gesture whose page indexes a remote document just invalidated. */
  const abandonGesture = () => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    queueMicrotask(sync.penUp);
    stopHoldTimer();
    if (gesture.kind === "transform") {
      gesture.float.width = 0;
      gesture.float.height = 0;
      if (overlayRef.current) overlayRef.current.style.transform = "";
      setTransforming(false);
      redrawInk();
    }
    clearLive();
  };

  const sync = useNoteSheetSync({
    threadRef: props.threadRef,
    threadKey,
    serialized,
    takePendingDocument: flushSave,
    gestureActive: () => gestureRef.current !== null,
    takeUserEdit: () => {
      const edited = userEditRef.current;
      userEditRef.current = false;
      return edited;
    },
    takeErased: () => {
      const taken = erasedRef.current;
      erasedRef.current = [];
      return taken;
    },
    onRemoteDocument: (document) => {
      const remote = parseSheet(document);
      if (!remote) return;
      abandonGesture();
      const edit = editingRef.current;
      const adopted = edit
        ? adoptUnderTextBox(sheetRef.current, remote, edit, textareaRef.current?.value ?? edit.text)
        : { sheet: remote, close: false };
      if (adopted.close) setEditing(null);
      // Adopted verbatim (parseSheet clamps the page) so the next save matches and is not re-pushed.
      commit(adopted.sheet, true, false, true);
    },
  });

  // Declared after sync so its own hide and unmount flush run first and take the pending ink;
  // flushing here first left the ink only in local storage, and the next load replaced it.
  const flushOnHide = useEffectEvent(() => void flushSave());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes a deferred ink save to storage when the page hides or the panel closes
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushOnHide();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushOnHide);
      flushOnHide();
    };
  }, []);

  const syncPoint = sync.syncPoint;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- offers the current page to this thread's send path while the sheet is open
  useEffect(
    () =>
      registerNoteSheetPageSource(threadKey, {
        fingerprint: (pageIndex) => sheetPageFingerprint(sheetRef.current, pageIndex),
        render: (pageIndex) => pageFile(sheetRef.current, pageIndex ?? sheetRef.current.current),
        pageCount: () => sheetRef.current.pages.length,
        // Ink still waiting for the pen to rest has not reached sync, but it is newer than the server.
        syncPoint: () => {
          const point = syncPoint();
          return point && saveTimerRef.current !== null ? { ...point, dirty: true } : point;
        },
      }),
    [threadKey, syncPoint],
  );

  /** Commits the open text box (blank text removes it) and closes the editor. */
  const finishEditing = () => {
    const edit = editingRef.current;
    if (!edit) return;
    const text = textareaRef.current?.value ?? edit.text;
    setEditing(null);
    const next = updateCurrentPage(sheetRef.current, (page) =>
      editItems(page, upsertTextItem(page.items, { ...edit, text })),
    );
    if (next === sheetRef.current) redrawInk();
    else commit(next, true);
  };

  /** Opens the text box under `point`, or a new one there. */
  const startEditing = (point: NotePoint) => {
    const page = currentPage(sheetRef.current);
    const texts = page.items.filter((item): item is NoteTextItem => item.kind === "text");
    const hit = itemAt(itemRects(texts), point.x, point.y);
    let item = texts.find((entry) => entry.id === hit);
    if (!item) {
      if (page.items.length >= MAX_PAGE_ITEMS) {
        toastManager.add({ type: "error", title: "This page has too many items" });
        return;
      }
      const size = TEXT_SIZES[widthIndex] ?? TEXT_SIZES[1];
      const lineHeight = size * TEXT_LINE_HEIGHT;
      let x = Math.max(0, point.x);
      let width = Math.min(TEXT_DEFAULT_WIDTH, PAGE_WIDTH - TEXT_MARGIN - x);
      if (width < TEXT_MIN_WIDTH) {
        width = TEXT_MIN_WIDTH;
        x = PAGE_WIDTH - TEXT_MARGIN - TEXT_MIN_WIDTH;
      }
      item = {
        kind: "text",
        id: noteItemId(),
        x,
        y: Math.max(0, Math.min(PAGE_HEIGHT - lineHeight, point.y - lineHeight / 2)),
        width,
        text: "",
        size,
        color: NOTE_COLORS[colorIndex] ?? NOTE_COLORS[0],
        author: "me",
      };
    }
    const opened = item;
    // Rendered synchronously so the focus below stays inside the tap, which iPadOS needs.
    flushSync(() => setEditing(opened));
    redrawInk();
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    fitTextarea(textarea);
  };

  const toPoint = (event: PointerEvent): NotePoint => {
    const rect = liveRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scaleRef.current,
      y: (event.clientY - rect.top) / scaleRef.current,
      p: event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5,
    };
  };

  const eraseStep = (gesture: EraseGesture, point: NotePoint) => {
    const next = eraseAt(gesture.strokes, point.x, point.y, ERASER_RADIUS);
    if (next === gesture.strokes) return;
    gesture.strokes = next;
    redrawInk({ strokes: next });
  };

  const paintLive = (stroke: NoteStroke) => {
    const ctx = canvasContext(liveRef.current);
    if (!ctx) return;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    const sheet = sheetRef.current;
    drawStroke(ctx, stroke, pageShowsDark(sheet, currentPage(sheet)), true);
  };

  /** Fires once the pen has rested; a recognised shape replaces the live stroke. */
  const snapHeldShape = (gesture: DrawGesture) => {
    holdTimerRef.current = null;
    gesture.holdAnchor = null;
    if (gestureRef.current !== gesture || gesture.shaped) return;
    const points = gesture.stroke.points;
    const last = points.at(-1)!;
    gesture.samples.push({ x: last.x, y: last.y, t: performance.now() });
    if (!isHoldGesture(gesture.samples, HOLD_MS, HOLD_RADIUS)) return;
    const shape = recognizeShape(points);
    if (!shape) return;
    const pressure = points.reduce((sum, point) => sum + point.p, 0) / points.length;
    const outline = shapeToPoints(snapShape(shape, sheetRef.current.paper));
    points.splice(0, points.length, ...outline.map(({ x, y }) => ({ x, y, p: pressure })));
    gesture.shaped = true;
    paintLive(gesture.stroke);
  };

  const armHoldTimer = (gesture: DrawGesture) => {
    const last = gesture.stroke.points.at(-1)!;
    const anchor = gesture.holdAnchor;
    // Pencils keep reporting tiny moves while resting, so only real movement re-arms.
    if (anchor && Math.hypot(last.x - anchor.x, last.y - anchor.y) <= HOLD_RADIUS / 2) return;
    stopHoldTimer();
    gesture.holdAnchor = last;
    holdTimerRef.current = window.setTimeout(() => snapHeldShape(gesture), HOLD_MS + 50);
  };

  /** Lifts the selection off the page so it can be dragged or resized. */
  const startTransform = (
    pointerId: number,
    point: NotePoint,
    current: Selection,
    mode: TransformGesture["mode"],
    slop: number,
  ) => {
    const live = liveRef.current!;
    live.style.opacity = "1";
    const page = currentPage(sheetRef.current);
    const chosen = new Set(current.indexes);
    const lifted = new Set(current.itemIds);
    const float = document.createElement("canvas");
    float.width = live.width;
    float.height = live.height;
    const floatCtx = canvasContext(float);
    if (floatCtx) {
      drawPageContent(
        floatCtx,
        {
          strokes: current.indexes.map((index) => page.strokes[index]!),
          items: selectedItems(page, current),
        },
        {
          paper: null,
          dark: pageShowsDark(sheetRef.current, page),
          top: 0,
          bottom: PAGE_HEIGHT,
          background: null,
          image: readyImage,
        },
      );
    }
    redrawInk({
      strokes: page.strokes.filter((_, index) => !chosen.has(index)),
      hidden: lifted,
    });
    const gesture: TransformGesture = {
      kind: "transform",
      pointerId,
      mode,
      selection: current,
      start: point,
      float,
      dx: 0,
      dy: 0,
      factor: 1,
      slop,
    };
    gestureRef.current = gesture;
    setTransforming(true);
    paintTransform(gesture);
  };

  const startLassoOrTransform = (pointerId: number, point: NotePoint) => {
    const current = selectionRef.current;
    const live = liveRef.current!;
    live.style.opacity = "1";
    if (current) {
      const hit = current.area
        ? null
        : hitTestSelection(point, current.bounds, SELECTION_HANDLE_PX / scaleRef.current);
      if (hit) {
        startTransform(pointerId, point, current, hit === "inside" ? "move" : "scale", 0);
        return;
      }
      setSelection(null);
    }
    clearLive();
    gestureRef.current = { kind: "lasso", pointerId, path: [point], length: 0 };
  };

  /** The move tool: press an item and drag it. Bare paper scrolls. */
  const startMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = toPoint(event.nativeEvent);
    const page = currentPage(sheetRef.current);
    const rectsOf = (kind: NoteItem["kind"]) =>
      itemRects(page.items.filter((item) => item.kind === kind));
    const reach = event.pointerType === "touch" ? MOVE_REACH_PX.touch : MOVE_REACH_PX.precise;
    const pick = pickAt(
      page.strokes,
      rectsOf("text"),
      rectsOf("image"),
      point,
      reach / scaleRef.current,
    );
    const current = selectionRef.current;
    const press = movePress(current, pick, point, SELECTION_HANDLE_PX / scaleRef.current);
    const next = press === "pick" ? selectionOf(page, pick!.indexes, pick!.itemIds) : current;
    if (press === "empty" || !next) {
      setSelection(null);
      gestureRef.current = scrollGesture(event);
      return;
    }
    if (press === "pick") setSelection(next);
    startTransform(
      event.pointerId,
      point,
      next,
      press === "resize" ? "scale" : "move",
      MOVE_SLOP_PX / scaleRef.current,
    );
  };

  const paintTransform = (gesture: TransformGesture) => {
    const live = liveRef.current;
    const ctx = live?.getContext("2d");
    if (!live || !ctx) return;
    const ratio = live.width / PAGE_WIDTH;
    const { minX, minY } = gesture.selection.bounds;
    const { dx, dy, factor } = gesture;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, live.width, live.height);
    ctx.setTransform(
      factor,
      0,
      0,
      factor,
      (dx + minX * (1 - factor)) * ratio,
      (dy + minY * (1 - factor)) * ratio,
    );
    ctx.drawImage(gesture.float, 0, 0);
    if (overlayRef.current) {
      const scale = scaleRef.current;
      overlayRef.current.style.transform = `translate(${dx * scale}px, ${dy * scale}px) scale(${factor})`;
    }
  };

  const transformStep = (gesture: TransformGesture, point: NotePoint) => {
    const dx = point.x - gesture.start.x;
    const dy = point.y - gesture.start.y;
    if (Math.hypot(dx, dy) < gesture.slop) return;
    gesture.slop = 0;
    if (gesture.mode === "move") {
      Object.assign(gesture, clampMove(gesture.selection.bounds, dx, dy));
    } else {
      const { minX, minY } = gesture.selection.bounds;
      const sx = gesture.start.x - minX;
      const sy = gesture.start.y - minY;
      const reach = sx * sx + sy * sy;
      const factor = reach > 0 ? ((point.x - minX) * sx + (point.y - minY) * sy) / reach : 1;
      gesture.factor = Math.max(0.2, Math.min(5, factor));
    }
    paintTransform(gesture);
  };

  /** One undo step for the moved or resized selection, which stays selected. */
  const replaceSelection = (
    current: Selection,
    changed: ReadonlyArray<NoteStroke>,
    items: PageItems,
  ) => {
    const strokes = [...currentPage(sheetRef.current).strokes];
    current.indexes.forEach((index, k) => {
      strokes[index] = changed[k]!;
    });
    const next = updateCurrentPage(sheetRef.current, (page) =>
      editContent(page, { strokes, items }),
    );
    commit(next, true);
    setSelection(selectionOf(currentPage(next), current.indexes, current.itemIds));
  };

  const finishTransform = (gesture: TransformGesture, cancelled: boolean) => {
    gesture.float.width = 0;
    gesture.float.height = 0;
    if (overlayRef.current) overlayRef.current.style.transform = "";
    setTransforming(false);
    clearLive();
    const { selection: current, dx, dy, factor } = gesture;
    const changed = gesture.mode === "move" ? dx !== 0 || dy !== 0 : factor !== 1;
    if (cancelled || !changed) {
      redrawInk();
      return;
    }
    const page = currentPage(sheetRef.current);
    const chosen = current.indexes.map((index) => page.strokes[index]!);
    const ids = new Set(current.itemIds);
    const origin = { x: current.bounds.minX, y: current.bounds.minY };
    if (gesture.mode === "move") {
      replaceSelection(
        current,
        translateStrokes(chosen, dx, dy),
        translateItems(page.items, ids, dx, dy),
      );
      return;
    }
    replaceSelection(
      current,
      scaleStrokes(chosen, factor, origin).map((stroke) => ({
        ...stroke,
        width: Math.max(0.5, Math.min(100, stroke.width * factor)),
      })),
      scaleItems(page.items, ids, factor, origin),
    );
  };

  const endPinch = () => {
    if (!pinchRef.current) return;
    pinchRef.current = null;
    sharpenPage();
  };

  /** Follows a finger going down; true when it belongs to a pinch and so draws nothing. */
  const trackTouch = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const touches = touchesRef.current;
    // A primary touch is the only one down, so anything still listed lost its pointerup.
    if (event.isPrimary) {
      endPinch();
      touches.clear();
      firstTouchAtRef.current = event.timeStamp;
    }
    touches.set(event.pointerId, scrollerPoint(event));
    if (pinchRef.current) return true;
    if (touches.size !== 2) return false;
    const active = gestureRef.current;
    const joins = pinchMayStart({
      active: active ? gesturePointerTypeRef.current : null,
      sinceFirstTouch: event.timeStamp - firstTouchAtRef.current,
      sincePen: event.timeStamp - penAtRef.current,
    });
    if (!joins) return false;
    if (active) {
      abandonGesture();
      redrawInk();
    }
    const [first, second] = [...touches.keys()] as [number, number];
    for (const id of [first, second]) event.currentTarget.setPointerCapture(id);
    event.preventDefault();
    lastTapRef.current = null;
    pinchRef.current = {
      ids: [first, second],
      view: readViewport(),
      start: fingersOf(touches.get(first)!, touches.get(second)!),
    };
    return true;
  };

  /** True when the move was a pinching or resting finger's. */
  const pinchMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const touches = touchesRef.current;
    if (event.pointerType !== "touch" || !touches.has(event.pointerId)) return false;
    touches.set(event.pointerId, scrollerPoint(event));
    const pinch = pinchRef.current;
    if (!pinch) return false;
    if (pinch.ids.includes(event.pointerId)) {
      const [first, second] = pinch.ids;
      const now = fingersOf(touches.get(first)!, touches.get(second)!);
      showViewport(pinchView(pinch.view, pinch.start, now));
    }
    return true;
  };

  /** True when the lifted finger ended or sat out a pinch. */
  const liftTouch = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== "touch") return false;
    touchesRef.current.delete(event.pointerId);
    const pinch = pinchRef.current;
    if (!pinch) return false;
    if (pinch.ids.includes(event.pointerId)) endPinch();
    return true;
  };

  /** A second quick tap on a scrolling finger fits the page to the panel again. */
  const tapToFit = (gesture: ScrollGesture, event: ReactPointerEvent<HTMLCanvasElement>) => {
    const moved = Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y);
    const tap = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    const brief = isTap({
      moved,
      held: event.timeStamp - gesture.startedAt,
      sincePen: event.timeStamp - penAtRef.current,
    });
    const previous = lastTapRef.current;
    lastTapRef.current = brief ? tap : null;
    if (!brief || !isDoubleTap(previous, tap)) return;
    lastTapRef.current = null;
    if (zoomRef.current > NOTE_ZOOM_MIN) fitPage(scrollerPoint(event));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "pen") {
      if (fullScreen && !toolsTucked) setToolsTucked(true);
      markPenSeen();
      penAtRef.current = event.timeStamp;
      lastTapRef.current = null;
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "touch") {
      if (trackTouch(event)) return;
    } else {
      endPinch();
    }
    const active = gestureRef.current;
    if (active) {
      const action = pointerDownAction(
        { pointerId: active.pointerId, pointerType: gesturePointerTypeRef.current },
        event.pointerType,
        event.pointerId,
      );
      if (action === "ignore") return;
      // Before the first pen touch a resting palm draws; the pen's arrival shows it was a palm.
      if (event.pointerType === "pen" && gesturePointerTypeRef.current === "touch") {
        abandonGesture();
      } else {
        // The last stroke's pointerup was lost, or a palm is holding a scroll: finish it first.
        endGesture(active, null, false);
      }
    }
    gesturePointerTypeRef.current = event.pointerType;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    // Lets a paste reach the sheet after drawing, without taking focus from the composer.
    if (document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
    // The move tool takes fingers even after a pencil, since it draws nothing.
    if (tool !== "move" && !pointerDraws(event.pointerType, penSeen)) {
      gestureRef.current = scrollGesture(event);
      return;
    }
    if (editingRef.current) {
      // A tap outside the open text box closes it rather than starting something new.
      finishEditing();
      gestureRef.current = scrollGesture(event);
      return;
    }
    if (tool === "move") {
      startMove(event);
      return;
    }
    const point = toPoint(event.nativeEvent);
    if (tool === "text") {
      gestureRef.current = { kind: "text", pointerId: event.pointerId, start: point };
      return;
    }
    if (tool === "lasso") {
      startLassoOrTransform(event.pointerId, point);
      return;
    }
    if (tool === "eraser") {
      const strokes = currentPage(sheetRef.current).strokes;
      const gesture: EraseGesture = {
        kind: "erase",
        pointerId: event.pointerId,
        before: strokes,
        strokes,
      };
      gestureRef.current = gesture;
      eraseStep(gesture, point);
      return;
    }
    const highlighter = tool === "highlighter";
    const simulate = tool === "pen" && event.pointerType !== "pen";
    const stroke = {
      tool: highlighter ? "highlighter" : "pen",
      color: (highlighter ? HIGHLIGHTER_COLORS : NOTE_COLORS)[colorIndex] ?? NOTE_COLORS[0],
      width:
        (NOTE_WIDTHS[widthIndex] ?? NOTE_WIDTHS[1]) * (highlighter ? HIGHLIGHTER_WIDTH_FACTOR : 1),
      points: [simulate ? { ...point, p: SIMULATED_START_PRESSURE } : point],
    } satisfies NoteStroke;
    const live = liveRef.current!;
    live.style.opacity = highlighter ? String(HIGHLIGHTER_ALPHA) : "1";
    if (tool === "line") {
      const start = { ...snapToPaper(point, sheetRef.current.paper), p: 0.5 };
      const line = { ...stroke, points: [start, start] };
      gestureRef.current = { kind: "line", pointerId: event.pointerId, stroke: line };
      paintLive(line);
      return;
    }
    gestureRef.current = {
      kind: "draw",
      pointerId: event.pointerId,
      stroke,
      simulate,
      lastTime: event.timeStamp,
      samples: [{ x: point.x, y: point.y, t: event.timeStamp }],
      holdAnchor: null,
      shaped: false,
    };
    paintLive(stroke);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "pen" && event.buttons !== 0) penAtRef.current = event.timeStamp;
    if (pinchMove(event)) return;
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.kind === "scroll") {
      scrollerRef.current?.scrollBy(gesture.last.x - event.clientX, gesture.last.y - event.clientY);
      gesture.last = { x: event.clientX, y: event.clientY };
      return;
    }
    if (gesture.kind === "text") return;
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const events = coalesced.length > 0 ? coalesced : [event.nativeEvent];
    if (gesture.kind === "erase") {
      for (const entry of events) eraseStep(gesture, toPoint(entry));
      return;
    }
    if (gesture.kind === "transform") {
      transformStep(gesture, toPoint(event.nativeEvent));
      return;
    }
    if (gesture.kind === "line") {
      const end = { ...snapToPaper(toPoint(event.nativeEvent), sheetRef.current.paper), p: 0.5 };
      gesture.stroke.points[1] = end;
      paintLive(gesture.stroke);
      return;
    }
    if (gesture.kind === "lasso") {
      const ctx = canvasContext(liveRef.current);
      const scale = scaleRef.current;
      for (const entry of events) {
        const point = toPoint(entry);
        const last = gesture.path.at(-1)!;
        const step = Math.hypot(point.x - last.x, point.y - last.y);
        if (step < 2) continue;
        gesture.path.push(point);
        if (ctx) {
          ctx.strokeStyle = LASSO_COLOR;
          ctx.lineWidth = 1.5 / scale;
          ctx.setLineDash([6 / scale, 4 / scale]);
          ctx.lineDashOffset = gesture.length;
          ctx.beginPath();
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(point.x, point.y);
          ctx.stroke();
        }
        gesture.length += step;
      }
      ctx?.setLineDash([]);
      return;
    }
    if (gesture.shaped) return;
    const points = gesture.stroke.points;
    const pen = gesture.stroke.tool === "pen";
    for (const entry of events) {
      const raw = toPoint(entry);
      const last = points.at(-1)!;
      if (Math.abs(raw.x - last.x) + Math.abs(raw.y - last.y) >= 0.5) {
        const p = gesture.simulate
          ? simulatedPressure({ ...last, t: gesture.lastTime }, { ...raw, t: entry.timeStamp })
          : raw.p;
        points.push({ ...raw, p });
        gesture.lastTime = entry.timeStamp;
      }
      if (pen) gesture.samples.push({ x: raw.x, y: raw.y, t: entry.timeStamp });
    }
    if (pen) armHoldTimer(gesture);
    paintLive(gesture.stroke);
  };

  const finishGesture = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    if (event.pointerType === "pen") penAtRef.current = event.timeStamp;
    if (liftTouch(event)) return;
    const gesture = gestureRef.current;
    // Another pointer's up or cancel (a palm) never ends this gesture.
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.kind === "scroll" && !cancelled) tapToFit(gesture, event);
    endGesture(gesture, toPoint(event.nativeEvent), cancelled);
    // Safari can still leave a highlight from a stroke that crossed the toolbar; clear it.
    const selected = window.getSelection();
    if (
      selected &&
      !selected.isCollapsed &&
      !(document.activeElement instanceof HTMLTextAreaElement)
    ) {
      selected.removeAllRanges();
    }
  };

  /** Ends a gesture; `end` is null when a newer pointer forced it, which never opens a text box. */
  const endGesture = (gesture: Gesture, end: NotePoint | null, cancelled: boolean) => {
    gestureRef.current = null;
    // After this gesture's own work; a load that waited for the pen then runs.
    queueMicrotask(sync.penUp);
    stopHoldTimer();
    if (gesture.kind === "text") {
      if (end === null || cancelled) return;
      const moved = Math.hypot(end.x - gesture.start.x, end.y - gesture.start.y);
      if (moved <= TAP_DISTANCE) startEditing(gesture.start);
      return;
    }
    if (gesture.kind === "transform") {
      finishTransform(gesture, cancelled);
      return;
    }
    if (gesture.kind === "lasso") {
      clearLive();
      if (cancelled) return;
      const page = currentPage(sheetRef.current);
      const rects = itemRects(page.items);
      let ids = rectsInLasso(rects, gesture.path).map((index) => rects[index]!.id);
      const indexes = strokesInLasso(page.strokes, gesture.path);
      if (indexes.length === 0 && ids.length === 0 && gesture.length < TAP_DISTANCE) {
        const start = gesture.path[0]!;
        const hit = itemAt(rects, start.x, start.y);
        if (hit) ids = [hit];
      }
      const area = gesture.length < TAP_DISTANCE ? null : loopArea(gesture.path);
      setSelection(
        selectionOf(page, indexes, ids) ??
          (area ? { indexes: [], itemIds: [], bounds: area, area: true } : null),
      );
      return;
    }
    if (gesture.kind === "erase") {
      if (gesture.strokes !== gesture.before) {
        commit(
          updateCurrentPage(sheetRef.current, (page) => editPage(page, gesture.strokes)),
          false,
          true,
        );
      }
      return;
    }
    if (gesture.kind !== "draw" && gesture.kind !== "line") return;
    clearLive();
    // iPadOS can cancel the pen mid-stroke (a system gesture); keep the ink drawn so far.
    if (cancelled && gesture.stroke.points.length < 2) return;
    if (gesture.kind === "line") {
      const [from, to] = gesture.stroke.points;
      if (!from || !to || Math.hypot(to.x - from.x, to.y - from.y) < 2) return;
    }
    // Text sits above ink, so a page with text is repainted instead of drawing the stroke on top.
    const page = currentPage(sheetRef.current);
    const hasText = page.items.some((item) => item.kind === "text");
    const ctx = hasText ? null : canvasContext(inkRef.current);
    if (ctx) drawStroke(ctx, gesture.stroke, pageShowsDark(sheetRef.current, page));
    commit(
      updateCurrentPage(sheetRef.current, (page) =>
        editPage(page, [...page.strokes, gesture.stroke]),
      ),
      hasText,
      true,
    );
  };

  const runBusy = (work: () => Promise<void>, failure: string) => {
    setBusy(true);
    void work()
      .catch(() => toastManager.add({ type: "error", title: failure }))
      .then(() => setBusy(false));
  };

  const attach = (
    indexes: number[],
    leftOut: number,
    prompt?: string,
    options?: NoteSheetAttachOptions,
  ) => {
    if (indexes.length === 0) return;
    const sheet = sheetRef.current;
    runBusy(async () => {
      // Busy (and the study buttons disabled) until the composer has the pages and has sent.
      await props.onAttachPages(
        await Promise.all(indexes.map((index) => pageFile(sheet, index))),
        prompt,
        options,
      );
      if (leftOut > 0) {
        toastManager.add({
          type: "info",
          title: `Attached the first ${indexes.length} pages`,
          description: `${leftOut} more ${leftOut === 1 ? "page was" : "pages were"} left out.`,
        });
      }
    }, "Couldn't attach the notes");
  };

  const copyPng = (png: () => Promise<Blob>, what: "page" | "selection") => {
    const fail = () => toastManager.add({ type: "error", title: `Couldn't copy the ${what}` });
    try {
      // Safari only allows the write if the ClipboardItem is made in the tap, with a pending blob.
      const item = new ClipboardItem({ "image/png": png() });
      navigator.clipboard.write([item]).then(
        () =>
          toastManager.add({
            type: "success",
            title: what === "page" ? "Page copied" : "Selection copied",
          }),
        fail,
      );
    } catch {
      fail();
    }
  };

  const copyPage = () => {
    const sheet = sheetRef.current;
    copyPng(() => pagePng(currentPage(sheet), sheet.paper), "page");
  };

  /** The selected strokes and items (over the PDF background), or a circled area, cropped. */
  const selectionPng = () => {
    const sheet = sheetRef.current;
    const page = currentPage(sheet);
    const current = selectionRef.current;
    if (!current) return null;
    const padding = current.area ? 0 : EXPORT_PADDING;
    const region = cropRect(current.bounds, padding, PAGE_WIDTH, PAGE_HEIGHT);
    if (current.area) return () => pagePng(page, sheet.paper, region);
    const chosen: DrawablePage = {
      strokes: current.indexes.map((index) => page.strokes[index]!),
      items: selectedItems(page, current),
      background: page.background,
    };
    return () => pagePng(chosen, sheet.paper, region);
  };

  const selectionActions = {
    duplicate: () => {
      const current = selectionRef.current;
      if (!current) return;
      const page = currentPage(sheetRef.current);
      const offset = { x: DUPLICATE_OFFSET, y: DUPLICATE_OFFSET };
      const copies = duplicateStrokes(
        current.indexes.map((index) => page.strokes[index]!),
        offset,
      );
      const itemCopies = duplicateItems(selectedItems(page, current), offset, noteItemId);
      const items = addItems(page.items, itemCopies);
      const strokes = [...page.strokes, ...copies];
      const next = updateCurrentPage(sheetRef.current, (entry) =>
        editContent(entry, { strokes, items }),
      );
      commit(next, true);
      setSelection(
        selectionOf(
          currentPage(next),
          copies.map((_, k) => page.strokes.length + k),
          items === page.items ? [] : itemCopies.map((item) => item.id),
        ),
      );
    },
    delete: () => {
      const current = selectionRef.current;
      if (!current) return;
      const chosen = new Set(current.indexes);
      const ids = new Set(current.itemIds);
      commit(
        updateCurrentPage(sheetRef.current, (page) =>
          editContent(page, {
            strokes: page.strokes.filter((_, index) => !chosen.has(index)),
            items: ids.size === 0 ? page.items : page.items.filter((item) => !ids.has(item.id)),
          }),
        ),
        true,
      );
    },
    ask: () => {
      const png = selectionPng();
      if (!png) return;
      const page = sheetRef.current.current + 1;
      runBusy(async () => {
        const blob = await png();
        const file = new File([blob], `notes-page-${page}-selection.png`, { type: "image/png" });
        // The composer reports its own failures, so nothing here claims it was sent.
        await props.onAttachPages([file], ASK_SELECTION_PROMPT, { send: true });
      }, "Couldn't send the selection");
    },
    copy: () => {
      const current = selectionRef.current;
      const png = selectionPng();
      if (!current || !png) return;
      if (current.area) {
        setNoteClip(null);
        copyPng(png, "selection");
        return;
      }
      const page = currentPage(sheetRef.current);
      const copied: NoteClip = {
        strokes: current.indexes.map((index) => page.strokes[index]!),
        items: selectedItems(page, current),
        picture: null,
      };
      setNoteClip(copied);
      toastManager.add({ type: "success", title: "Selection copied", description: "Tap Paste." });
      // The picture is for other apps; pasting onto a sheet works even where this is refused.
      const picture = png().then(async (blob) => {
        const bitmap = await createImageBitmap(blob);
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        if (readNoteClip() === copied) setNoteClip({ ...copied, picture: size });
        return blob;
      });
      try {
        void navigator.clipboard
          .write([new ClipboardItem({ "image/png": picture })])
          .catch(() => {});
      } catch {
        void picture.catch(() => {});
      }
    },
  };

  const pasteSelection = () => {
    const copied = readNoteClip();
    if (!copied) return;
    abandonGesture();
    finishEditing();
    const pasted = pasteClip(currentPage(sheetRef.current), copied, noteItemId);
    const next =
      pasted && updateCurrentPage(sheetRef.current, (page) => editContent(page, pasted.content));
    if (!pasted || !next || serializeSheet(next) === null) {
      toastManager.add({ type: "error", title: "The sheet has no room for that" });
      return;
    }
    commit(next, true);
    if (tool !== "move") setTool("lasso");
    setSelection(selectionOf(currentPage(next), pasted.indexes, pasted.itemIds));
  };

  /** A pasted picture that is our own copy of a selection pastes as the strokes themselves. */
  const pastePicture = async (file: Blob) => {
    const size = readNoteClip()?.picture;
    if (size) {
      const bitmap = await createImageBitmap(file).catch(() => null);
      const ours = bitmap?.width === size.width && bitmap.height === size.height;
      bitmap?.close();
      if (ours) return pasteSelection();
    }
    insertImage(file);
  };

  /** Downscales the image until the sheet can still be stored, centres it, and selects it. */
  const insertImage = (file: Blob) => {
    runBusy(async () => {
      for (const [maxSide, quality] of IMAGE_ENCODINGS) {
        const encoded = await encodeImage(file, maxSide, quality);
        const fit = Math.min(
          (PAGE_WIDTH * 0.8) / encoded.width,
          (PAGE_HEIGHT * 0.6) / encoded.height,
          2,
        );
        const width = encoded.width * fit;
        const height = encoded.height * fit;
        const item: NoteImageItem = {
          kind: "image",
          id: noteItemId(),
          x: (PAGE_WIDTH - width) / 2,
          y: (PAGE_HEIGHT - height) / 2,
          width,
          height,
          src: encoded.src,
        };
        const next = updateCurrentPage(sheetRef.current, (page) =>
          editItems(page, addItems(page.items, [item])),
        );
        if (next === sheetRef.current) {
          toastManager.add({ type: "error", title: "This page has too many items" });
          return;
        }
        if (serializeSheet(next) === null) continue;
        commit(next, true);
        setTool("lasso");
        setSelection(selectionOf(currentPage(next), [], [item.id]));
        return;
      }
      toastManager.add({
        type: "error",
        title: "The note sheet is too full for this image",
        description: "Delete some images or pages and try again.",
      });
    }, "Couldn't insert the image");
  };

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return;
    const file = [...event.clipboardData.files].find((entry) => entry.type.startsWith("image/"));
    if (!file) {
      if (!readNoteClip() || event.clipboardData.getData("text/plain")) return;
      event.preventDefault();
      pasteSelection();
      return;
    }
    event.preventDefault();
    void pastePicture(file);
  };

  const onPdfImported = (result: { readonly path: string; readonly pageCount: number }) => {
    const sheet = sheetRef.current;
    const existing = isBlankSheet(sheet) ? 0 : sheet.pages.length;
    const { pages, omitted } = planPdfPages(result.pageCount, existing);
    const next = addPdfPages(sheet, result.path, pages);
    if (next === sheet) {
      toastManager.add({ type: "error", title: "The note sheet has no room for more pages" });
      return;
    }
    commit(next, true);
    toastManager.add({
      type: "success",
      title: `Added ${pages.length} PDF pages${omitted > 0 ? ` (${omitted} left out, 200-page limit)` : ""}`,
    });
  };

  /** Downloads a PDF and, when allowed, also puts it in the project's notes folder. */
  const deliverPdf = (name: string, render: () => Promise<Uint8Array>) => {
    const threadRef = props.threadRef;
    const toProject = canSavePdfToProject;
    runBusy(async () => {
      const bytes = await render();
      downloadPdf(bytes, name);
      if (!toProject) return;
      const result = await saveNoteSheetPdfToProject({ threadRef, fileName: name, bytes });
      toastManager.add(
        result.saved
          ? { type: "success", title: `Saved to ${result.path}` }
          : {
              type: "error",
              title: "Couldn't save the PDF to the project",
              description: result.message,
            },
      );
    }, "Couldn't save the PDF");
  };

  const savePdf = () => {
    const sheet = sheetRef.current;
    if (inkedPageIndexes(sheet).length === 0) return;
    deliverPdf(noteSheetPdfName(props.threadTitle, new Date()), () => renderSheetPdf(sheet));
  };

  const saveLetterPdf = () => {
    const sheet = sheetRef.current;
    const page = currentPage(sheet);
    const name = noteSheetPdfName(props.threadTitle, new Date());
    const letterName = name.replace(/\.pdf$/, ` page ${sheet.current + 1} letter.pdf`);
    deliverPdf(letterName, async () => {
      // Measured with the math fonts loaded, so the sizes are the ones that print.
      await mathFontsFor(page.items);
      const frame = letterFrame(page, canvasMeasure);
      const warning = printWarning(page, frame.pointsPerUnit, canvasMeasure);
      if (warning) {
        toastManager.add({ type: "warning", title: "Small print", description: warning });
      }
      return renderLetterPdf(page, frame.height);
    });
  };

  // iPadOS keeps focus in the text box when a button is tapped, so it never blurs by itself.
  const closeTextBox = () => {
    textareaRef.current?.blur();
    finishEditing();
  };
  const exitFullScreen = () => {
    closeTextBox();
    useRightPanelStore.getState().setMaximized(rightPanelHostRef(props.threadRef), false);
  };
  const onFullScreenEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    // Escape in the text box closes the box first; open menus and dialogs close themselves.
    if (target?.closest("textarea, input, [role=menu], [role=dialog], [role=listbox]")) return;
    exitFullScreen();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window key listener is the only way to catch Escape when focus is outside the sheet
  useEffect(() => {
    if (!fullScreen) return;
    const onKeyDown = (event: KeyboardEvent) => onFullScreenEscape(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullScreen]);

  const sheet = () => sheetRef.current;
  const actions = {
    onTool: (next: NoteTool) => {
      closeTextBox();
      setSelection(null);
      setTool(next);
    },
    onColor: setColorIndex,
    onWidth: setWidthIndex,
    onUndo: () => commit(updateCurrentPage(sheet(), undoPage), true),
    onRedo: () => commit(updateCurrentPage(sheet(), redoPage), true),
    onPage: (delta: -1 | 1) => commit(goToPage(sheet(), sheet().current + delta), true),
    onAddPage: () => commit(addPage(sheet()), true),
    onAppendPage: () => commit(appendPage(sheet()), true),
    onGoToPage: (index: number) => commit(goToPage(sheet(), index), true),
    onMovePage: (delta: -1 | 1) =>
      commit(movePage(sheet(), sheet().current, sheet().current + delta), true),
    onReorderPage: (from: number, to: number) => {
      const next = movePage(sheet(), from, to);
      if (next === sheet()) return;
      commit(next, true);
      let undone = false;
      toastManager.add({
        type: "success",
        title: `Moved page ${from + 1} to ${to + 1}`,
        actionProps: {
          children: "Undo",
          onClick: () => {
            // A closed sheet's copy is stale, and saving it would drop newer writing.
            if (undone || !rootRef.current) return;
            undone = true;
            const reverted = undoPageMove(sheet(), next, from, to);
            if (reverted) commit(reverted, true);
            else
              toastManager.add({ type: "error", title: "The pages changed; move it back by hand" });
          },
        },
      });
    },
    onDarkPaper: (dark: boolean) => commit(setDarkPaper(sheet(), dark), true),
    onTogglePageStrip: () => {
      const open = !stripOpenRef.current;
      stripOpenRef.current = open;
      writePageStripOpen(open);
      setStripOpen(open);
      refreshStrip();
    },
    onDuplicatePage: () => commit(duplicatePage(sheet()), true),
    onDeletePage: () => {
      // No confirm prompt: iPad home-screen apps drop window.confirm, so undo replaces it.
      const before = sheet();
      commit(deletePage(before), true);
      toastManager.add({
        type: "success",
        title: before.pages.length > 1 ? "Page deleted" : "Page cleared",
        actionProps: {
          children: "Undo",
          // A closed sheet's copy is stale, and saving it would drop newer writing.
          onClick: () => rootRef.current && commit(before, true),
        },
      });
    },
    onClearPage: () => {
      void confirmed("Clear everything on this page?").then((ok) => {
        if (ok) commit(clearPage(sheet()), true);
      });
    },
    onPaper: (paper: PaperStyle) => commit({ ...sheet(), paper }, true),
    onInsertImage: () => imageInputRef.current?.click(),
    onCopyPage: copyPage,
    onAskAboutPage: () => attach([sheet().current], 0),
    onTypedNotes: () => attach([sheet().current], 0, NOTE_SHEET_TYPED_NOTES_PROMPT),
    onAttachAllPages: () => {
      const { indexes, leftOut } = pagesToAttach(sheet());
      attach(indexes, leftOut);
    },
    onSavePdf: savePdf,
    onSaveLetterPdf: saveLetterPdf,
    onCheatSheet: () => {
      const { indexes, leftOut } = pagesToAttach(sheet());
      attach(indexes, leftOut, CHEAT_SHEET_PROMPT);
    },
    onRefresh: () => {
      setRefreshing(true);
      setSyncResult(null);
      // An earlier tap's timer would clear this tap's result.
      if (syncNoteTimerRef.current !== null) window.clearTimeout(syncNoteTimerRef.current);
      syncNoteTimerRef.current = null;
      void sync.syncNow(SYNC_NOW_TIMEOUT_MS).then((result) => {
        setRefreshing(false);
        // A failure shows through the sync status, which also says whether ink is unsaved.
        setSyncResult(result === "synced" || result === "timeout" ? result : null);
        // "Synced just now" goes stale; failures stay until the next tap.
        if (result === "synced") {
          syncNoteTimerRef.current = window.setTimeout(() => {
            syncNoteTimerRef.current = null;
            setSyncResult(null);
          }, 5_000);
        }
      });
    },
    onRestoreVersion: sheetWriterDevice() ? () => setHistoryOpen(true) : undefined,
  };

  // Never reloads: a load here replaced fresh ink with an older server copy.
  const study = (action: StudyAction, onPaper: boolean) => {
    if (!studyAttachesPage(action)) {
      const prompt = studyPrompt(action, onPaper);
      void flushLiveSnapshot().then(() => props.onAttachPages([], prompt, { send: true }));
      return;
    }
    setBusy(true);
    void sync
      .save(FRESH_PAGE_TIMEOUT_MS)
      .then(() => attach([sheet().current], 0, studyPrompt(action, onPaper), { send: true }));
  };

  const jump = useNoteSheetJump(threadKey);
  const applyJump = useEffectEvent((request: NoteSheetJumpRequest, pageCount: number) => {
    const step = noteSheetJumpStep(request, pageCount, Date.now());
    if (step === "drop") clearNoteSheetJump(threadKey, request);
    if (step === "fetch") sync.reload();
    if (step !== "show") return;
    // A remote turn can land under a stroke or text box, which must not follow to the new page.
    if (request.pageIndex !== sheetRef.current.current) {
      abandonGesture();
      finishEditing();
    }
    commit(goToPage(sheetRef.current, request.pageIndex), true);
    clearNoteSheetJump(threadKey, request);
  });
  const pageCount = view.count;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a page request, held outside React until this sheet has that page (re-checked when pages arrive)
  useEffect(() => {
    if (jump !== null && sync.loadSettled) applyJump(jump, pageCount);
  }, [jump, pageCount, sync.loadSettled]);

  const wantsBlankPage = useNoteSheetBlankPageRequest(threadKey);
  const applyBlankPage = useEffectEvent(() => {
    if (!takeNoteSheetBlankPage(threadKey)) return;
    // The page is about to change under any stroke or text box in progress.
    abandonGesture();
    finishEditing();
    const next = openBlankPage(sheetRef.current);
    if (pageHasContent(next.pages[next.current]!)) {
      toastManager.add({ type: "error", title: "The note sheet is full" });
    } else if (next !== sheetRef.current) commit(next, true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the panel's New note request after the server copy has loaded, so the page is not added to a stale sheet
  useEffect(() => {
    if (wantsBlankPage && sync.loadSettled) applyBlankPage();
  }, [wantsBlankPage, sync.loadSettled]);

  const runVoiceCommand = useStableCallback((command: NoteSheetCommand) => {
    if (command === "next-page") actions.onPage(1);
    else if (command === "previous-page") actions.onPage(-1);
    else if (command === "new-page") actions.onAddPage();
    else if (command === "undo") actions.onUndo();
    else if (command === "redo") actions.onRedo();
    else if (command === "ask-about-page") actions.onAskAboutPage();
    else actions.onSavePdf();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- voice commands reach the open sheet through a module-level registry keyed by thread
  useEffect(
    () =>
      registerNoteSheetCommands(threadKey, {
        "next-page": () => runVoiceCommand("next-page"),
        "previous-page": () => runVoiceCommand("previous-page"),
        "new-page": () => runVoiceCommand("new-page"),
        undo: () => runVoiceCommand("undo"),
        redo: () => runVoiceCommand("redo"),
        "ask-about-page": () => runVoiceCommand("ask-about-page"),
        "save-pdf": () => runVoiceCommand("save-pdf"),
      }),
    [threadKey, runVoiceCommand],
  );

  const toolbar = (
    <>
      <NoteSheetHistoryDialog
        threadRef={props.threadRef}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onRestored={() => void sync.fresh(FRESH_PAGE_TIMEOUT_MS)}
      />
      <NoteAgentPagesDialog
        threadRef={props.threadRef}
        request={agentPagesAt}
        onClose={() => closeAgentPagesView(threadKey)}
        renderPage={renderAgentPage}
        onAddToSheet={(page) => {
          const next = appendPage(sheetRef.current, page);
          if (next === sheetRef.current) {
            toastManager.add({ type: "error", title: "The note sheet has no room for more pages" });
            return;
          }
          commit(next, true);
        }}
      />
      <NoteSheetToolbar
        threadKey={threadKey}
        syncStatus={sync.status}
        view={view}
        tool={tool}
        colorIndex={colorIndex}
        widthIndex={widthIndex}
        busy={busy}
        refreshing={refreshing}
        syncNote={
          refreshing
            ? "Syncing…"
            : syncResult === "synced"
              ? "Synced just now"
              : syncResult === "timeout"
                ? "Sync is slow · tap again"
                : null
        }
        pageStripOpen={stripOpen}
        actions={actions}
        {...(fullScreen
          ? {
              fullScreen: {
                study: <NoteStudyBar inline disabled={!view.hasInk || busy} onStudy={study} />,
                onExit: exitFullScreen,
              },
            }
          : {})}
        search={<NoteSheetSearchButton threadRef={props.threadRef} />}
        pdfImport={
          <NotePdfImportButton
            threadRef={props.threadRef}
            disabled={busy}
            onImported={onPdfImported}
          />
        }
      />
    </>
  );
  const studyBar = <NoteStudyBar disabled={!view.hasInk || busy} onStudy={study} />;
  const toolsShown = fullScreen && !toolsTucked;

  const onTwoFingerStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    const { touches } = event;
    if (touches.length === 2) {
      const start = new Map(
        Array.from(touches, (touch) => [touch.identifier, { x: touch.clientX, y: touch.clientY }]),
      );
      twoFingerRef.current = {
        start,
        touch: { startedAt: event.timeStamp, moved: 0, crowded: false },
      };
    } else if (touches.length > 2 && twoFingerRef.current) {
      twoFingerRef.current.touch = { ...twoFingerRef.current.touch, crowded: true };
    }
  };
  const onTwoFingerMove = (event: ReactTouchEvent<HTMLDivElement>) => {
    const current = twoFingerRef.current;
    if (!current) return;
    let moved = current.touch.moved;
    for (const touch of Array.from(event.touches)) {
      const start = current.start.get(touch.identifier);
      if (start)
        moved = Math.max(moved, Math.hypot(touch.clientX - start.x, touch.clientY - start.y));
    }
    current.touch = { ...current.touch, moved };
  };
  const onTwoFingerEnd = (event: ReactTouchEvent<HTMLDivElement>) => {
    const current = twoFingerRef.current;
    if (!current || event.touches.length > 0) return;
    twoFingerRef.current = null;
    if (isTwoFingerTap(current.touch, event.timeStamp)) setToolsTucked(false);
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={cn(
        "flex h-full min-h-0 flex-col bg-background outline-none select-none [-webkit-touch-callout:none] [-webkit-user-select:none]",
        fullScreen && "pt-status-bar pr-safe pb-safe pl-safe",
      )}
      onPaste={onPaste}
      onTouchStart={fullScreen ? onTwoFingerStart : undefined}
      onTouchMove={fullScreen ? onTwoFingerMove : undefined}
      onTouchEnd={fullScreen ? onTwoFingerEnd : undefined}
      onCopy={(event) => {
        const { target } = event;
        if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return;
        if (!selectionRef.current) return;
        event.preventDefault();
        selectionActions.copy();
      }}
    >
      {fullScreen ? null : toolbar}
      {fullScreen ? null : studyBar}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) insertImage(file);
        }}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Over the paper, so tucking the toolbar never resizes the page under the pen. */}
        {toolsShown ? (
          <div className="absolute inset-x-0 top-0 z-30 border-b bg-background shadow-sm">
            {toolbar}
          </div>
        ) : null}
        {fullScreen && !toolsShown ? (
          <div className="absolute top-1.5 left-1/2 z-30 -translate-x-1/2">
            <NoteSheetQuickStrip
              view={view}
              tool={tool}
              actions={actions}
              onShowTools={() => setToolsTucked(false)}
              onExit={exitFullScreen}
            />
          </div>
        ) : null}
        {clip && (tool === "lasso" || tool === "move") ? (
          <div className={cn("absolute left-3 z-20", fullScreen ? "top-14" : "top-3")}>
            <Button size="sm" variant="outline" onClick={pasteSelection}>
              <ClipboardPasteIcon />
              Paste
            </Button>
          </div>
        ) : null}
        {zoomPercent > 100 ? (
          <div className={cn("absolute right-3 z-20", fullScreen ? "top-14" : "top-3")}>
            <Button
              size="sm"
              variant="outline"
              // A palm can brush it mid-stroke, and moving the page then would drag the line off.
              onClick={() => {
                if (!gestureRef.current) fitPage();
              }}
            >
              {zoomPercent}% · Fit
            </Button>
          </div>
        ) : null}
        <div
          ref={scrollerRef}
          className="min-h-0 flex-1 overflow-auto bg-muted select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
        >
          <div
            ref={pageRef}
            className="@container relative"
            style={{
              backgroundColor: view.pageDark ? PAPER_COLORS.dark.page : PAPER_COLORS.light.page,
            }}
          >
            <canvas ref={inkRef} className="absolute inset-0 size-full" />
            <canvas
              ref={liveRef}
              aria-label={`Note sheet, page ${view.current + 1}`}
              className="absolute inset-0 size-full touch-none select-none [-webkit-touch-callout:none]"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={(event) => finishGesture(event, false)}
              onPointerCancel={(event) => finishGesture(event, true)}
              onContextMenu={(event) => event.preventDefault()}
            />
            {editing ? (
              <textarea
                key={editing.id}
                ref={textareaRef}
                aria-label="Text box"
                defaultValue={editing.text}
                rows={1}
                maxLength={MAX_TEXT_CHARS}
                className="absolute z-10 resize-none overflow-hidden rounded-sm border-0 bg-transparent p-0 outline-1 outline-primary outline-dashed select-text [-webkit-user-select:text] [overflow-wrap:anywhere]"
                style={{
                  left: percent(editing.x, PAGE_WIDTH),
                  top: percent(editing.y, PAGE_HEIGHT),
                  width: percent(editing.width, PAGE_WIDTH),
                  fontSize: `${(editing.size / PAGE_WIDTH) * 100}cqw`,
                  lineHeight: TEXT_LINE_HEIGHT,
                  fontFamily: TEXT_FONT_FAMILY,
                  color: displayInkColor(editing.color, view.pageDark),
                }}
                onInput={(event) => fitTextarea(event.currentTarget)}
                onBlur={finishEditing}
                onKeyDown={(event) => {
                  if (event.key === "Escape") event.currentTarget.blur();
                }}
              />
            ) : null}
            {selection ? (
              <div
                ref={overlayRef}
                className="pointer-events-none absolute origin-top-left rounded-sm border border-dashed border-primary"
                style={{
                  left: percent(selection.bounds.minX, PAGE_WIDTH),
                  top: percent(selection.bounds.minY, PAGE_HEIGHT),
                  width: percent(selection.bounds.maxX - selection.bounds.minX, PAGE_WIDTH),
                  height: percent(selection.bounds.maxY - selection.bounds.minY, PAGE_HEIGHT),
                }}
              >
                {selection.area ? null : (
                  <span className="absolute -right-2 -bottom-2 size-4 rounded-full border-2 border-background bg-primary shadow-sm" />
                )}
              </div>
            ) : null}
            {selection && !transforming ? (
              <SelectionBar
                bounds={selection.bounds}
                area={selection.area ?? false}
                busy={busy}
                onDuplicate={selectionActions.duplicate}
                onDelete={selectionActions.delete}
                onAsk={selectionActions.ask}
                onCopy={selectionActions.copy}
              />
            ) : null}
          </div>
        </div>
      </div>
      {stripOpen && !fullScreen ? (
        <NotePageStrip
          entries={strip}
          current={view.current}
          canAdd={view.canAddPage}
          render={renderThumbnail}
          onSelect={actions.onGoToPage}
          onAdd={actions.onAppendPage}
          onReorder={actions.onReorderPage}
        />
      ) : null}
    </div>
  );
}

/** Actions for a lasso selection, below it (or above it near the page bottom). */
function SelectionBar(props: {
  readonly bounds: LassoBounds;
  readonly area: boolean;
  readonly busy: boolean;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
  readonly onAsk: () => void;
  readonly onCopy: () => void;
}) {
  const { bounds } = props;
  const centerX = Math.max(18, Math.min(82, ((bounds.minX + bounds.maxX) / 2 / PAGE_WIDTH) * 100));
  const above = bounds.maxY > PAGE_HEIGHT - 160;
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className={
        above
          ? "absolute z-10 flex -translate-x-1/2 -translate-y-full items-center gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
          : "absolute z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
      }
      style={{
        left: `${centerX}%`,
        top: above
          ? `calc(${percent(bounds.minY, PAGE_HEIGHT)} - 8px)`
          : `calc(${percent(bounds.maxY, PAGE_HEIGHT)} + 8px)`,
      }}
    >
      {props.area ? null : (
        <>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Duplicate selection"
            title="Duplicate"
            onClick={props.onDuplicate}
          >
            <CopyPlusIcon />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Delete selection"
            title="Delete"
            onClick={props.onDelete}
          >
            <Trash2Icon />
          </Button>
        </>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label="Copy selection"
        title="Copy"
        onClick={props.onCopy}
      >
        <ClipboardCopyIcon />
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={props.onAsk}>
        <MessageSquarePlusIcon />
        Ask about selection
      </Button>
    </div>
  );
}
