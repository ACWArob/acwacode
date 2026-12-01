import { NOTE_SHEET_AGENT_INK } from "@t3tools/shared/noteSheetCompose";
import { PlusIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { PAPER_COLORS } from "./noteDark.logic";
import { PAGE_HEIGHT, PAGE_WIDTH } from "./NoteSheet.logic";
import { scrollToReveal, type StripEntry, ThumbnailCache } from "./notePageStrip.logic";

/** Thumbnail width in CSS pixels; the height follows the page's aspect. */
const THUMB_WIDTH = 60;
const THUMB_HEIGHT = Math.round((THUMB_WIDTH * PAGE_HEIGHT) / PAGE_WIDTH);
const MAX_THUMBNAILS = 80;
const REVEAL_MARGIN = 8;
const STRIP_KEY = "kotrai:note-sheet:page-strip:v1";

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

/** A row of page thumbnails under the sheet: tap one to go there, or "+" to add a page. */
export function NotePageStrip(props: {
  readonly entries: ReadonlyArray<StripEntry>;
  readonly current: number;
  readonly canAdd: boolean;
  readonly render: RenderThumbnail;
  readonly onSelect: (index: number) => void;
  readonly onAdd: () => void;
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

  const current = props.current;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the strip so the current page's thumbnail is visible
  useEffect(() => {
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
          onSelect={props.onSelect}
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
  readonly onSelect: (index: number) => void;
}) {
  const { index, entry, widthPx, request } = props;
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
      className={
        props.current
          ? "flex shrink-0 flex-col items-center gap-0.5 rounded-md bg-accent p-1"
          : "flex shrink-0 flex-col items-center gap-0.5 rounded-md p-1 hover:bg-accent"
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
