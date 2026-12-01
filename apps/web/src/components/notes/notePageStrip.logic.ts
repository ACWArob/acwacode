import {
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
