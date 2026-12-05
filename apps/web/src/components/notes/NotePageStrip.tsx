import { NOTE_SHEET_AGENT_INK } from "@t3tools/shared/noteSheetCompose";
import { PlusIcon } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { PAPER_COLORS } from "./noteDark.logic";
import { PAGE_HEIGHT, PAGE_WIDTH } from "./NoteSheet.logic";
import {
  clampDrag,
  dragStep,
  dropIndex,
  edgeScroll,
  movedIndex,
  scrollToReveal,
  type StripEntry,
  ThumbnailCache,
  type TileBox,
} from "./notePageStrip.logic";

/** Thumbnail width in CSS pixels; the height follows the page's aspect. */
const THUMB_WIDTH = 60;
const THUMB_HEIGHT = Math.round((THUMB_WIDTH * PAGE_HEIGHT) / PAGE_WIDTH);
const MAX_THUMBNAILS = 80;
const REVEAL_MARGIN = 8;
const STRIP_KEY = "kotrai:note-sheet:page-strip:v1";
const LONG_PRESS_MS = 400;
/** Finger or pencil travel that makes a press a scroll; a mouse starts dragging past it. */
const PRESS_SLOP = 8;

// Keyed by page content, so every sheet and every copy of a page shares one bitmap.
const thumbnails = new ThumbnailCache<ImageBitmap>(MAX_THUMBNAILS, (bitmap) => bitmap.close());

export function readPageStripOpen(): boolean {
  try {
    return window.localStorage.getItem(STRIP_KEY) === "open";
  } catch {
    return false;
  }
}

export function writePageStripOpen(open: boolean): void {
  try {
    window.localStorage.setItem(STRIP_KEY, open ? "open" : "closed");
  } catch {
    // Storage unavailable: the choice lasts for this visit only.
  }
}

/** Renders page `index` as it is now, with the key of what was rendered; null on failure. */
export type RenderThumbnail = (
  index: number,
  widthPx: number,
) => Promise<{ readonly key: string; readonly image: ImageBitmap } | null>;

interface Job {
  readonly index: number;
  readonly cacheKey: string;
  readonly done: (image: ImageBitmap | null) => void;
}

const idle = (run: () => void) => {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 500 });
  } else {
    window.setTimeout(run, 16);
  }
};

function drawThumbnail(canvas: HTMLCanvasElement, image: ImageBitmap): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
}

/** A press on a thumbnail, which may become a drag. */
interface Press {
  readonly pointerId: number;
  readonly from: number;
  readonly startX: number;
  readonly startY: number;
  /** The dragged page and the page count, so a sheet that changed under the drag drops nothing. */
  readonly key: string;
  readonly count: number;
  x: number;
  timer: number | null;
  frame: number | null;
  /** Set once dragging: the tiles as they were, and the press in scroll content coordinates. */
  drag: { readonly tiles: ReadonlyArray<TileBox>; readonly anchor: number; to: number } | null;
}

interface DragView {
  readonly from: number;
  readonly to: number;
  readonly dx: number;
  readonly step: number;
}

/**
 * A row of page thumbnails under the sheet: tap one to go there, hold and drag it to reorder (a
 * mouse drags at once), or "+" to add a page.
 */
export function NotePageStrip(props: {
  readonly entries: ReadonlyArray<StripEntry>;
  readonly current: number;
  readonly canAdd: boolean;
  readonly render: RenderThumbnail;
  readonly onSelect: (index: number) => void;
  readonly onAdd: () => void;
  readonly onReorder: (from: number, to: number) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const queueRef = useRef<Job[]>([]);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);
  const widthPx = Math.round(THUMB_WIDTH * (window.devicePixelRatio || 1));

  const pump = useStableCallback(function next(): void {
    if (runningRef.current || !mountedRef.current) return;
    const job = queueRef.current.shift();
    if (!job) return;
    const cached = thumbnails.get(job.cacheKey);
    if (cached) {
      job.done(cached);
      next();
      return;
    }
    runningRef.current = true;
    // One page at a time, when the main thread is idle, so drawing never waits on thumbnails.
    idle(() => {
      void props
        .render(job.index, widthPx)
        .catch(() => null)
        .then((result) => {
          runningRef.current = false;
          if (result) thumbnails.set(`${result.key}@${widthPx}`, result.image);
          // A page edited since it was queued renders again once its new key arrives.
          job.done(result && `${result.key}@${widthPx}` === job.cacheKey ? result.image : null);
          next();
        });
    });
  });

  const request = useStableCallback(
    (index: number, cacheKey: string, done: (image: ImageBitmap | null) => void) => {
      queueRef.current = queueRef.current.filter((job) => job.cacheKey !== cacheKey);
      queueRef.current.push({ index, cacheKey, done });
      pump();
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops queued thumbnail renders when the strip closes
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current = [];
    };
  }, []);

  const pressRef = useRef<Press | null>(null);
  const [dragView, setDragView] = useState<DragView | null>(null);
  /** The click that follows a drag must not turn the page. */
  const draggedRef = useRef(false);
  /** A drop that renumbers the current page leaves the strip where the user dropped it. */
  const keepScrollRef = useRef(false);

  const contentX = (clientX: number) => {
    const scroller = scrollerRef.current!;
    return clientX - scroller.getBoundingClientRect().left + scroller.scrollLeft;
  };

  const followDrag = () => {
    const press = pressRef.current;
    if (!press?.drag) return;
    const { tiles, anchor } = press.drag;
    const tile = tiles[press.from]!;
    const dx = contentX(press.x) - anchor;
    press.drag.to = dropIndex(tiles, press.from, tile.left + tile.width / 2 + dx);
    setDragView({
      from: press.from,
      to: press.drag.to,
      dx: clampDrag(tiles, press.from, dx),
      step: dragStep(tiles, press.from),
    });
  };

  /** Runs only while the dragged tile is held at an end of a strip that can still scroll. */
  const scrollAtEdge = () => {
    const press = pressRef.current;
    const scroller = scrollerRef.current;
    if (!press?.drag || !scroller || press.frame !== null) return;
    const speed = edgeScroll(press.x, scroller.getBoundingClientRect());
    if (speed === 0) return;
    press.frame = window.requestAnimationFrame(() => {
      press.frame = null;
      const before = scroller.scrollLeft;
      scroller.scrollLeft += speed;
      if (scroller.scrollLeft === before) return;
      followDrag();
      scrollAtEdge();
    });
  };

  const startDrag = () => {
    const press = pressRef.current;
    const scroller = scrollerRef.current;
    if (!press || !scroller) return;
    const tiles = [...scroller.querySelectorAll<HTMLElement>("[data-page-index]")].map((tile) => ({
      left: tile.offsetLeft,
      width: tile.offsetWidth,
    }));
    press.drag = { tiles, anchor: contentX(press.startX), to: press.from };
    draggedRef.current = true;
    scroller.setPointerCapture(press.pointerId);
    followDrag();
  };

  const endPress = () => {
    const press = pressRef.current;
    if (!press) return;
    if (press.timer !== null) window.clearTimeout(press.timer);
    if (press.frame !== null) window.cancelAnimationFrame(press.frame);
    pressRef.current = null;
    setDragView(null);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pressRef.current?.drag) return;
    endPress();
    draggedRef.current = false;
    const tile = (event.target as Element).closest<HTMLElement>("[data-page-index]");
    if (!tile || event.button !== 0) return;
    const from = Number(tile.dataset.pageIndex);
    const press: Press = {
      pointerId: event.pointerId,
      from,
      startX: event.clientX,
      startY: event.clientY,
      key: props.entries[from]!.key,
      count: props.entries.length,
      x: event.clientX,
      timer: null,
      frame: null,
      drag: null,
    };
    pressRef.current = press;
    if (event.pointerType !== "mouse") press.timer = window.setTimeout(startDrag, LONG_PRESS_MS);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    // A mouse released outside the strip before dragging never reports its pointerup here.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      endPress();
      return;
    }
    press.x = event.clientX;
    if (!press.drag) {
      const travel = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (travel <= PRESS_SLOP) return;
      if (event.pointerType !== "mouse") {
        endPress();
        return;
      }
      startDrag();
    }
    followDrag();
    scrollAtEdge();
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const to = press.drag?.to ?? press.from;
    endPress();
    if (to === press.from) return;
    if (props.entries.length !== press.count || props.entries[press.from]?.key !== press.key)
      return;
    keepScrollRef.current = movedIndex(props.current, press.from, to) !== props.current;
    props.onReorder(press.from, to);
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pressRef.current?.pointerId === event.pointerId) endPress();
  };

  const dropPress = useStableCallback(endPress);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once a long press has become a drag, only a non-passive native listener can stop touch from scrolling the strip
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const holdStill = (event: Event) => {
      if (pressRef.current?.drag) event.preventDefault();
    };
    // A pencil landing means a finger already on the strip is the resting hand.
    const dropPalm = (event: PointerEvent) => {
      if (event.pointerType === "pen" && pressRef.current?.pointerId !== event.pointerId)
        dropPress();
    };
    scroller.addEventListener("touchmove", holdStill, { passive: false });
    window.addEventListener("pointerdown", dropPalm, true);
    return () => {
      window.removeEventListener("pointerdown", dropPalm, true);
      scroller.removeEventListener("touchmove", holdStill);
      dropPress();
    };
  }, [dropPress]);

  const current = props.current;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the strip so the current page's thumbnail is visible
  useEffect(() => {
    if (keepScrollRef.current) {
      keepScrollRef.current = false;
      return;
    }
    const scroller = scrollerRef.current;
    const tile = scroller?.querySelector<HTMLElement>(`[data-page-index="${current}"]`);
    if (!scroller || !tile) return;
    const left = scrollToReveal(
      { left: scroller.scrollLeft, width: scroller.clientWidth },
      { left: tile.offsetLeft, width: tile.offsetWidth },
      REVEAL_MARGIN,
    );
    if (left !== null) scroller.scrollTo({ left, behavior: "smooth" });
  }, [current]);

  return (
    <div
      ref={scrollerRef}
      role="toolbar"
      aria-label="Pages"
      className="relative flex shrink-0 touch-pan-x items-start gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain border-t bg-background px-2 py-1 select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerEnd}
      onContextMenu={(event) => event.preventDefault()}
    >
      {props.entries.map((entry, index) => (
        <PageThumb
          // oxlint-disable-next-line react/no-array-index-key -- a tile is a page position; its content key can repeat across duplicated pages
          key={index}
          index={index}
          entry={entry}
          current={index === current}
          widthPx={widthPx}
          request={request}
          drag={dragView}
          onSelect={(page) => {
            if (!draggedRef.current) props.onSelect(page);
            draggedRef.current = false;
          }}
        />
      ))}
      <button
        type="button"
        aria-label="Add page at the end"
        disabled={!props.canAdd}
        className="flex shrink-0 flex-col items-center gap-0.5 rounded-md p-1 text-muted-foreground hover:bg-accent disabled:opacity-50"
        onClick={props.onAdd}
      >
        <span
          className="flex items-center justify-center rounded-sm border border-dashed"
          style={{ width: THUMB_WIDTH, height: THUMB_HEIGHT }}
        >
          <PlusIcon className="size-5" />
        </span>
        <span className="text-2xs leading-4">Add</span>
      </button>
    </div>
  );
}

function PageThumb(props: {
  readonly index: number;
  readonly entry: StripEntry;
  readonly current: boolean;
  readonly widthPx: number;
  readonly request: (
    index: number,
    cacheKey: string,
    done: (image: ImageBitmap | null) => void,
  ) => void;
  readonly drag: DragView | null;
  readonly onSelect: (index: number) => void;
}) {
  const { index, entry, widthPx, request, drag } = props;
  const lifted = drag?.from === index;
  const offset = !drag
    ? 0
    : lifted
      ? drag.dx
      : (movedIndex(index, drag.from, drag.to) - index) * drag.step;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheKey = `${entry.key}@${widthPx}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paints the canvas from the thumbnail cache, rendering it once the tile scrolls into view
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cached = thumbnails.get(cacheKey);
    if (cached) {
      drawThumbnail(canvas, cached);
      return;
    }
    // The old picture stays until the new one is ready, so an edited page never flashes blank.
    let live = true;
    const observer = new IntersectionObserver(
      (records) => {
        if (!records.some((record) => record.isIntersecting)) return;
        observer.disconnect();
        request(index, cacheKey, (image) => {
          if (live && image) drawThumbnail(canvas, image);
        });
      },
      { rootMargin: "0px 200px" },
    );
    observer.observe(canvas);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [cacheKey, index, request]);

  const label = `Page ${index + 1}${entry.title ? `, ${entry.title}` : ""}${entry.agent ? ", has agent notes" : ""}`;
  return (
    <button
      type="button"
      data-page-index={index}
      aria-label={label}
      aria-current={props.current ? "page" : undefined}
      className={cn(
        "flex shrink-0 flex-col items-center gap-0.5 rounded-md p-1 hover:bg-accent",
        props.current && "bg-accent",
        lifted && "relative z-10 cursor-grabbing bg-popover opacity-90 shadow-lg",
        drag && !lifted && "transition-transform duration-150",
      )}
      style={
        drag ? { transform: `translateX(${offset}px)${lifted ? " scale(1.08)" : ""}` } : undefined
      }
      onClick={() => props.onSelect(index)}
    >
      <span className="relative">
        <canvas
          ref={canvasRef}
          width={widthPx}
          height={Math.round((widthPx * PAGE_HEIGHT) / PAGE_WIDTH)}
          className={
            props.current
              ? "block rounded-sm ring-2 ring-primary"
              : "block rounded-sm ring-1 ring-border"
          }
          style={{
            width: THUMB_WIDTH,
            height: THUMB_HEIGHT,
            backgroundColor: entry.dark ? PAPER_COLORS.dark.page : PAPER_COLORS.light.page,
          }}
        />
        {entry.agent ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 size-2 rounded-full ring-1 ring-background"
            style={{ backgroundColor: NOTE_SHEET_AGENT_INK }}
          />
        ) : null}
      </span>
      <span className="flex max-w-16 items-baseline gap-1 text-2xs leading-4">
        <span className="tabular-nums">{index + 1}</span>
        {entry.title ? <span className="truncate text-muted-foreground">{entry.title}</span> : null}
      </span>
    </button>
  );
}
