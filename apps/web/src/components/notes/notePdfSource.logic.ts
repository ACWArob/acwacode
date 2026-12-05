const PDF_WIDTH_BUCKET = 200;
export const NOTE_PDF_MAX_BYTES = 40 * 1024 * 1024;
const NAME_MAX_LENGTH = 120;

/** Rounds a requested width up to the next bucket so small resizes reuse one bitmap. */
export function widthBucket(widthPx: number, bucket = PDF_WIDTH_BUCKET): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return bucket;
  return Math.ceil(widthPx / bucket) * bucket;
}

/** A small least-recently-used map; `onEvict` runs for entries pushed out, replaced, or cleared. */
export class SmallLru<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(
    private readonly capacity: number,
    private readonly onEvict: (value: V, key: K) => void = () => {},
  ) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: K): V | undefined {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key) as V;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.entries.has(key)) {
      const previous = this.entries.get(key) as V;
      this.entries.delete(key);
      if (previous !== value) this.onEvict(previous, key);
    }
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const [oldestKey, oldest] = this.entries.entries().next().value as [K, V];
      this.entries.delete(oldestKey);
      this.onEvict(oldest, oldestKey);
    }
  }

  delete(key: K): void {
    if (!this.entries.has(key)) return;
    const value = this.entries.get(key) as V;
    this.entries.delete(key);
    this.onEvict(value, key);
  }

  clear(): void {
    const evicted = [...this.entries];
    this.entries.clear();
    for (const [key, value] of evicted) this.onEvict(value, key);
  }
}

/** FNV-1a, 32-bit, as 8 hex digits. Works without `crypto.subtle`, which plain-http LAN origins lack. */
export function fnv1aHex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= bytes[index] as number;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * `notes/<name>-<hash>.pdf`, using the server's stem rules so it keeps the name as given.
 * The content hash keeps a different file with the same name from replacing an imported one.
 */
export function notePdfFileName(originalName: string, hash: string): string {
  const stem = originalName
    .normalize("NFC")
    .replace(/^.*[/\\]/, "")
    .replace(/\.pdf$/i, "")
    .replace(/[^\p{L}\p{N} ._-]+/gu, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s.-]+/, "")
    .slice(0, NAME_MAX_LENGTH - hash.length - 1)
    .replace(/[\s.-]+$/, "");
  return `${stem === "" ? "slides" : stem}-${hash}.pdf`;
}

/** Which PDF pages (1-based) get sheet pages, and how many the page cap leaves out. */
export function planPdfPages(
  pageCount: number,
  existingPageCount: number,
  maxPages = 200,
): { pages: number[]; omitted: number } {
  const total = Math.max(0, Math.floor(pageCount));
  const room = Math.max(0, maxPages - Math.max(0, existingPageCount));
  const taken = Math.min(total, room);
  return { pages: Array.from({ length: taken }, (_, index) => index + 1), omitted: total - taken };
}
