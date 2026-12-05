import {
  movePage,
  type NotePage,
  type NoteSheet,
  pageExtrasFingerprint,
  pageHasAgentContent,
  pageShowsDark,
} from "./NoteSheet.logic";
import { fingerprintStrokes } from "./noteSheetPageSource";

export interface StripEntry {
  /** Changes exactly when the page's thumbnail would look different. */
  readonly key: string;
  readonly title: string;
  readonly agent: boolean;
  readonly dark: boolean;
}

// Pages are immutable, so an untouched page keeps its object and its key is hashed only once.
const contentKeys = new WeakMap<NotePage, string>();

/** Strokes, items and background, independent of the page's position. */
function pageContentKey(page: NotePage): string {
  const cached = contentKeys.get(page);
  if (cached !== undefined) return cached;
  const key = `${fingerprintStrokes(page.strokes, 0) ?? "-"}|${pageExtrasFingerprint(page) ?? "-"}`;
  contentKeys.set(page, key);
  return key;
}

/** What a thumbnail of `page` depends on: its content, the paper style, and dark paper. */
export const thumbnailKey = (sheet: NoteSheet, page: NotePage): string =>
  `${pageContentKey(page)}|${sheet.paper}|${pageShowsDark(sheet, page) ? "d" : "l"}`;

export function stripEntries(sheet: NoteSheet): StripEntry[] {
  return sheet.pages.map((page) => {
    const dark = pageShowsDark(sheet, page);
    return {
      key: thumbnailKey(sheet, page),
      title: page.title ?? "",
      agent: pageHasAgentContent(page),
      dark,
    };
  });
}

export const sameStripEntries = (
  a: ReadonlyArray<StripEntry>,
  b: ReadonlyArray<StripEntry>,
): boolean =>
  a.length === b.length &&
  a.every((entry, index) => {
    const other = b[index]!;
    return (
      entry.key === other.key &&
      entry.title === other.title &&
      entry.agent === other.agent &&
      entry.dark === other.dark
    );
  });

/** A least-recently-used map that hands evicted values to `dispose` (to close bitmaps). */
export class ThumbnailCache<T> {
  readonly #entries = new Map<string, T>();
  readonly #capacity: number;
  readonly #dispose: (value: T) => void;

  constructor(capacity: number, dispose: (value: T) => void) {
    this.#capacity = capacity;
    this.#dispose = dispose;
  }

  get size(): number {
    return this.#entries.size;
  }

  get(key: string): T | undefined {
    const value = this.#entries.get(key);
    if (value === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  set(key: string, value: T): void {
    const old = this.#entries.get(key);
    if (old !== undefined) {
      this.#entries.delete(key);
      if (old !== value) this.#dispose(old);
    }
    this.#entries.set(key, value);
    while (this.#entries.size > this.#capacity) {
      const [oldestKey, oldest] = this.#entries.entries().next().value as [string, T];
      this.#entries.delete(oldestKey);
      this.#dispose(oldest);
    }
  }
}

/** The scrollLeft that brings a tile fully into view, or null when it already is. */
export function scrollToReveal(
  view: { readonly left: number; readonly width: number },
  tile: { readonly left: number; readonly width: number },
  margin: number,
): number | null {
  if (tile.left - margin < view.left) return Math.max(0, tile.left - margin);
  if (tile.left + tile.width + margin > view.left + view.width) {
    return tile.left + tile.width + margin - view.width;
  }
  return null;
}

export interface TileBox {
  readonly left: number;
  readonly width: number;
}

/** The position a tile dragged from `from` would take with its middle at `center`. */
export function dropIndex(tiles: ReadonlyArray<TileBox>, from: number, center: number): number {
  return tiles.filter((tile, index) => index !== from && tile.left + tile.width / 2 < center)
    .length;
}

/** The drag offset that keeps the lifted tile between the first page and the last. */
export function clampDrag(tiles: ReadonlyArray<TileBox>, from: number, dx: number): number {
  const tile = tiles[from]!;
  const last = tiles.at(-1)!;
  const min = tiles[0]!.left - tile.left;
  const max = last.left + last.width - (tile.left + tile.width);
  return Math.max(min, Math.min(max, dx));
}

/** Where the page at `index` ends up once the page at `from` has moved to `to`. */
export function movedIndex(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < index && index <= to) return index - 1;
  if (to <= index && index < from) return index + 1;
  return index;
}

/** How far a neighbour slides to make room: the dragged tile's width plus the gap between tiles. */
export function dragStep(tiles: ReadonlyArray<TileBox>, from: number): number {
  const [first, second] = tiles;
  const gap = first && second ? second.left - first.left - first.width : 0;
  return (tiles[from]?.width ?? 0) + gap;
}

const EDGE_ZONE = 36;
const EDGE_SPEED = 8;

/** Pixels per frame to scroll the strip while a dragged tile is held near either end. */
export function edgeScroll(
  x: number,
  view: { readonly left: number; readonly right: number },
): number {
  if (x < view.left + EDGE_ZONE) return -EDGE_SPEED;
  return x > view.right - EDGE_ZONE ? EDGE_SPEED : 0;
}

/**
 * Moves a page back after `after` moved it from `from` to `to`, keeping anything written since.
 * Null when the pages changed so much that the moved one cannot be told apart.
 */
export function undoPageMove(
  sheet: NoteSheet,
  after: NoteSheet,
  from: number,
  to: number,
): NoteSheet | null {
  if (sheet.pages.length !== after.pages.length) return null;
  const found = sheet.pages.indexOf(after.pages[to]!);
  if (found >= 0) return movePage(sheet, found, from);
  // The moved page itself was written on: it is still at `to` if every other page is untouched.
  const others = after.pages.every((page, index) => index === to || sheet.pages[index] === page);
  return others ? movePage(sheet, to, from) : null;
}
