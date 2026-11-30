import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { observeResize } from "~/lib/observeResize";
import { toastManager } from "../ui/toast";
import {
  addPage,
  buildJpegPdf,
  clearPage,
  currentPage,
  deletePage,
  duplicatePage,
  editPage,
  emptySheet,
  ERASER_RADIUS,
  eraseAt,
  goToPage,
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_WIDTH_FACTOR,
  inkedPageIndexes,
  inkVerticalRange,
  NOTE_COLORS,
  NOTE_WIDTHS,
  noteSheetPdfName,
  type NotePoint,
  type NoteSheet,
  type NoteStroke,
  type NoteTool,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  type PageStrokes,
  pagesToAttach,
  type PaperStyle,
  parseSheet,
  pointerDraws,
  redoPage,
  serializeSheet,
  sheetView,
  strokeWidthAt,
  undoPage,
  updateCurrentPage,
} from "./NoteSheet.logic";
import { NoteSheetToolbar } from "./NoteSheetToolbar";

const HIGHLIGHTER_ALPHA = 0.35;
const EXPORT_PADDING = 48;
const PDF_SCALE = 2;

// Palm rejection holds for the rest of the tab's life once a pen touches any sheet.
let penSeen = false;

const storageKey = (threadKey: string) => `kotrai:note-sheet:v1:${threadKey}`;

function loadSheet(threadKey: string): NoteSheet {
  try {
    return parseSheet(window.localStorage.getItem(storageKey(threadKey))) ?? emptySheet();
  } catch {
    return emptySheet();
  }
}

function saveSheet(threadKey: string, sheet: NoteSheet): void {
  try {
    const text = serializeSheet(sheet);
    if (text !== null) window.localStorage.setItem(storageKey(threadKey), text);
  } catch {
    // Storage full or unavailable: the notes stay in memory for this visit.
  }
}

const mid = (a: NotePoint, b: NotePoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The smoothed curve around point k (1 <= k <= n-2); defined once point k+1 exists. */
function drawSegment(ctx: CanvasRenderingContext2D, stroke: NoteStroke, k: number): void {
  const points = stroke.points;
  const start = k === 1 ? points[0]! : mid(points[k - 1]!, points[k]!);
  const end = mid(points[k]!, points[k + 1]!);
  ctx.lineWidth = strokeWidthAt(stroke, points[k]!.p);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.quadraticCurveTo(points[k]!.x, points[k]!.y, end.x, end.y);
  ctx.stroke();
}

function drawDot(ctx: CanvasRenderingContext2D, stroke: NoteStroke): void {
  const point = stroke.points[0]!;
  ctx.beginPath();
  ctx.arc(point.x, point.y, strokeWidthAt(stroke, point.p) / 2, 0, Math.PI * 2);
  ctx.fill();
}

function prepare(ctx: CanvasRenderingContext2D, stroke: NoteStroke): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: NoteStroke): void {
  const points = stroke.points;
  const last = points.length - 1;
  ctx.save();
  prepare(ctx, stroke);
  if (stroke.tool === "highlighter") {
    // One path stroked once, so overlapping parts of the stroke do not darken.
    ctx.globalAlpha = HIGHLIGHTER_ALPHA;
    ctx.lineWidth = stroke.width;
    ctx.beginPath();
    ctx.moveTo(points[0]!.x, points[0]!.y);
    for (let k = 1; k < last; k++) {
      const end = mid(points[k]!, points[k + 1]!);
      ctx.quadraticCurveTo(points[k]!.x, points[k]!.y, end.x, end.y);
    }
    ctx.lineTo(points[last]!.x + (last === 0 ? 0.01 : 0), points[last]!.y);
    ctx.stroke();
  } else if (last === 0) {
    drawDot(ctx, stroke);
  } else {
    for (let k = 1; k < last; k++) drawSegment(ctx, stroke, k);
    const start = last === 1 ? points[0]! : mid(points[last - 1]!, points[last]!);
    ctx.lineWidth = strokeWidthAt(stroke, points[last]!.p);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(points[last]!.x, points[last]!.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPaper(ctx: CanvasRenderingContext2D, paper: PaperStyle, top: number, bottom: number) {
  if (paper === "blank") return;
  const step = paper === "lined" ? 48 : 40;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = paper === "lined" ? "#cbd5e1" : "#e2e8f0";
  ctx.beginPath();
  for (let y = Math.max(step, Math.ceil(top / step) * step); y < bottom; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(PAGE_WIDTH, y);
  }
  if (paper === "grid") {
    for (let x = step; x < PAGE_WIDTH; x += step) {
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** A canvas context drawing in page units at `scale` CSS pixels per unit. */
function canvasContext(canvas: HTMLCanvasElement | null, scale: number) {
  const ctx = canvas?.getContext("2d");
  if (!ctx) return null;
  const ratio = scale * window.devicePixelRatio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

function paintInk(
  canvas: HTMLCanvasElement | null,
  scale: number,
  sheet: NoteSheet,
  strokes: PageStrokes = currentPage(sheet).strokes,
): void {
  const ctx = canvasContext(canvas, scale);
  if (!ctx) return;
  ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  drawPaper(ctx, sheet.paper, 0, PAGE_HEIGHT);
  for (const stroke of strokes) drawStroke(ctx, stroke);
}

/** A white page (or a slice of it) at `scale` pixels per unit, for export. */
function renderPage(
  strokes: PageStrokes,
  paper: PaperStyle,
  scale: number,
  range: { top: number; bottom: number },
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(PAGE_WIDTH * scale);
  canvas.height = Math.round((range.bottom - range.top) * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, -range.top * scale);
  drawPaper(ctx, paper, range.top, range.bottom);
  for (const stroke of strokes) drawStroke(ctx, stroke);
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

/** The page cropped to its ink, as attached to the chat and copied. */
const pagePng = (strokes: PageStrokes, paper: PaperStyle) =>
  canvasBlob(
    renderPage(
      strokes,
      paper,
      1,
      inkVerticalRange(strokes, EXPORT_PADDING) ?? { top: 0, bottom: PAGE_HEIGHT },
    ),
    "image/png",
  );

async function pageFile(sheet: NoteSheet, index: number): Promise<File> {
  const blob = await pagePng(sheet.pages[index]!.strokes, sheet.paper);
  return new File([blob], `notes-page-${index + 1}.png`, { type: "image/png" });
}

async function downloadSheetPdf(sheet: NoteSheet, fileName: string): Promise<void> {
  const pages = [];
  for (const index of inkedPageIndexes(sheet)) {
    const canvas = renderPage(sheet.pages[index]!.strokes, sheet.paper, PDF_SCALE, {
      top: 0,
      bottom: PAGE_HEIGHT,
    });
    const size = { width: canvas.width, height: canvas.height };
    const blob = await canvasBlob(canvas, "image/jpeg", 0.9);
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), ...size });
  }
  const pdf = buildJpegPdf(pages);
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

type Gesture =
  | { kind: "draw"; pointerId: number; stroke: NoteStroke & { points: NotePoint[] }; drawn: number }
  | EraseGesture
  | { kind: "scroll"; pointerId: number; lastY: number };

/** A paged handwriting sheet in the right panel; its pages can go to the chat or a PDF. */
export function NoteSheetPanel(props: {
  readonly threadKey: string;
  readonly threadTitle: string;
  readonly onAttachPages: (files: File[]) => void;
}) {
  const { threadKey } = props;
  const [initialSheet] = useState(() => loadSheet(threadKey));
  const sheetRef = useRef(initialSheet);
  const [view, setView] = useState(() => sheetView(initialSheet));
  const [tool, setTool] = useState<NoteTool>("pen");
  const [colorIndex, setColorIndex] = useState(0);
  const [widthIndex, setWidthIndex] = useState(1);
  const [busy, setBusy] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const scaleRef = useRef(1);
  const gestureRef = useRef<Gesture | null>(null);

  const context = (canvas: HTMLCanvasElement | null) => canvasContext(canvas, scaleRef.current);

  const redrawInk = (override?: PageStrokes) =>
    paintInk(inkRef.current, scaleRef.current, sheetRef.current, override);

  const clearLive = () => {
    context(liveRef.current)?.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the canvases to the panel width and redraws when the panel is resized
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let width = 0;
    const resize = () => {
      if (scroller.clientWidth === width || scroller.clientWidth === 0) return;
      width = scroller.clientWidth;
      scaleRef.current = width / PAGE_WIDTH;
      const height = PAGE_HEIGHT * scaleRef.current;
      if (pageRef.current) {
        pageRef.current.style.width = `${width}px`;
        pageRef.current.style.height = `${height}px`;
      }
      for (const canvas of [inkRef.current, liveRef.current]) {
        if (!canvas) continue;
        canvas.width = Math.round(width * window.devicePixelRatio);
        canvas.height = Math.round(height * window.devicePixelRatio);
      }
      paintInk(inkRef.current, scaleRef.current, sheetRef.current);
    };
    resize();
    return observeResize(scroller, resize);
  }, []);

  const commit = (next: NoteSheet, redraw: boolean) => {
    const previous = sheetRef.current;
    if (next === previous) return;
    sheetRef.current = next;
    setView(sheetView(next));
    saveSheet(threadKey, next);
    if (!redraw) return;
    redrawInk();
    if (next.current !== previous.current && scrollerRef.current) scrollerRef.current.scrollTop = 0;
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
    redrawInk(next);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (gestureRef.current) return;
    if (event.pointerType === "pen") penSeen = true;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    if (!pointerDraws(event.pointerType, penSeen)) {
      gestureRef.current = { kind: "scroll", pointerId: event.pointerId, lastY: event.clientY };
      return;
    }
    const point = toPoint(event.nativeEvent);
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
    const stroke = {
      tool: highlighter ? "highlighter" : "pen",
      color: (highlighter ? HIGHLIGHTER_COLORS : NOTE_COLORS)[colorIndex] ?? NOTE_COLORS[0],
      width:
        (NOTE_WIDTHS[widthIndex] ?? NOTE_WIDTHS[1]) * (highlighter ? HIGHLIGHTER_WIDTH_FACTOR : 1),
      points: [point],
    } satisfies NoteStroke;
    gestureRef.current = { kind: "draw", pointerId: event.pointerId, stroke, drawn: 0 };
    const live = liveRef.current!;
    live.style.opacity = highlighter ? String(HIGHLIGHTER_ALPHA) : "1";
    const ctx = context(live);
    if (!ctx) return;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    prepare(ctx, stroke);
    drawDot(ctx, stroke);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.kind === "scroll") {
      if (scrollerRef.current) scrollerRef.current.scrollTop += gesture.lastY - event.clientY;
      gesture.lastY = event.clientY;
      return;
    }
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const events = coalesced.length > 0 ? coalesced : [event.nativeEvent];
    if (gesture.kind === "erase") {
      for (const entry of events) eraseStep(gesture, toPoint(entry));
      return;
    }
    const points = gesture.stroke.points;
    for (const entry of events) {
      const point = toPoint(entry);
      const last = points.at(-1)!;
      if (Math.abs(point.x - last.x) + Math.abs(point.y - last.y) >= 0.5) points.push(point);
    }
    const ctx = context(liveRef.current);
    if (!ctx) return;
    prepare(ctx, gesture.stroke);
    for (let k = gesture.drawn + 1; k <= points.length - 2; k++)
      drawSegment(ctx, gesture.stroke, k);
    gesture.drawn = Math.max(gesture.drawn, points.length - 2);
  };

  const finishGesture = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.kind === "erase") {
      if (gesture.strokes !== gesture.before) {
        commit(
          updateCurrentPage(sheetRef.current, (page) => editPage(page, gesture.strokes)),
          false,
        );
      }
      return;
    }
    if (gesture.kind !== "draw") return;
    clearLive();
    if (cancelled) return;
    const ctx = context(inkRef.current);
    if (ctx) drawStroke(ctx, gesture.stroke);
    commit(
      updateCurrentPage(sheetRef.current, (page) =>
        editPage(page, [...page.strokes, gesture.stroke]),
      ),
      false,
    );
  };

  const runBusy = (work: () => Promise<void>, failure: string) => {
    setBusy(true);
    void work()
      .catch(() => toastManager.add({ type: "error", title: failure }))
      .then(() => setBusy(false));
  };

  const attach = (indexes: number[], leftOut: number) => {
    if (indexes.length === 0) return;
    const sheet = sheetRef.current;
    runBusy(async () => {
      props.onAttachPages(await Promise.all(indexes.map((index) => pageFile(sheet, index))));
      if (leftOut > 0) {
        toastManager.add({
          type: "info",
          title: `Attached the first ${indexes.length} pages`,
          description: `${leftOut} more ${leftOut === 1 ? "page was" : "pages were"} left out.`,
        });
      }
    }, "Couldn't attach the notes");
  };

  const copyPage = () => {
    const sheet = sheetRef.current;
    const fail = () => toastManager.add({ type: "error", title: "Couldn't copy the page" });
    try {
      // Safari only allows the write if the ClipboardItem is made in the tap, with a pending blob.
      const item = new ClipboardItem({
        "image/png": pagePng(currentPage(sheet).strokes, sheet.paper),
      });
      navigator.clipboard
        .write([item])
        .then(() => toastManager.add({ type: "success", title: "Page copied" }), fail);
    } catch {
      fail();
    }
  };

  const savePdf = () => {
    const sheet = sheetRef.current;
    if (inkedPageIndexes(sheet).length === 0) return;
    const name = noteSheetPdfName(props.threadTitle, new Date());
    runBusy(() => downloadSheetPdf(sheet, name), "Couldn't save the PDF");
  };

  const sheet = () => sheetRef.current;
  const actions = {
    onTool: setTool,
    onColor: setColorIndex,
    onWidth: setWidthIndex,
    onUndo: () => commit(updateCurrentPage(sheet(), undoPage), true),
    onRedo: () => commit(updateCurrentPage(sheet(), redoPage), true),
    onPage: (delta: -1 | 1) => commit(goToPage(sheet(), sheet().current + delta), true),
    onAddPage: () => commit(addPage(sheet()), true),
    onDuplicatePage: () => commit(duplicatePage(sheet()), true),
    onDeletePage: () => {
      void confirmed(
        sheet().pages.length > 1 ? "Delete this page?" : "This is the only page. Clear it?",
      ).then((ok) => {
        if (ok) commit(deletePage(sheet()), true);
      });
    },
    onClearPage: () => {
      void confirmed("Clear everything on this page?").then((ok) => {
        if (ok) commit(clearPage(sheet()), true);
      });
    },
    onPaper: (paper: PaperStyle) => commit({ ...sheet(), paper }, true),
    onCopyPage: copyPage,
    onAskAboutPage: () => attach([sheet().current], 0),
    onAttachAllPages: () => {
      const { indexes, leftOut } = pagesToAttach(sheet());
      attach(indexes, leftOut);
    },
    onSavePdf: savePdf,
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <NoteSheetToolbar
        view={view}
        tool={tool}
        colorIndex={colorIndex}
        widthIndex={widthIndex}
        busy={busy}
        actions={actions}
      />
      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-muted">
        <div ref={pageRef} className="relative bg-white">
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
        </div>
      </div>
    </div>
  );
}
