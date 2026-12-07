import {
  NOTE_SHEET_AGENT_INK,
  NOTE_SHEET_MAX_PAGE_ITEMS,
  NOTE_SHEET_MAX_PAGES,
  NOTE_SHEET_MAX_STORED_CHARS,
  NOTE_SHEET_STORAGE_VERSION,
  type NotePageJson,
} from "@t3tools/shared/noteSheetCompose";
import { canonicalNoteStroke, noteInkHash, noteItemTombstone } from "@t3tools/shared/noteInk";

/**
 * The server reads the client-owned sheet document only to append agent pages and to summarize
 * it. Unknown keys on the sheet and its pages are kept as they are.
 */
type StoredSheet = Record<string, unknown> & {
  readonly v: number;
  readonly current: number;
  readonly pages: ReadonlyArray<unknown>;
};

const TYPED_TEXT_MAX = 1_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isPage = (value: unknown) =>
  Array.isArray(value) ||
  (isRecord(value) &&
    Array.isArray(value.s) &&
    (value.i === undefined || Array.isArray(value.i)) &&
    (value.n === undefined || typeof value.n === "string"));

const isBlankPage = (page: unknown) =>
  Array.isArray(page)
    ? page.length === 0
    : isRecord(page) &&
      Array.isArray(page.s) &&
      page.s.length === 0 &&
      (!Array.isArray(page.i) || page.i.length === 0) &&
      page.b === undefined;

/** Null when the document is not a sheet this server understands. */
export function parseStoredSheet(document: string): StoredSheet | null {
  let value: unknown;
  try {
    value = JSON.parse(document);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const { v, current, pages } = value;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) return null;
  if (!Array.isArray(pages) || !pages.every(isPage)) return null;
  return {
    ...value,
    v,
    current: typeof current === "number" && Number.isSafeInteger(current) ? current : 0,
    pages,
  };
}

export const emptyStoredSheet = (): StoredSheet => ({
  v: NOTE_SHEET_STORAGE_VERSION,
  current: 0,
  paper: "lined",
  pages: [],
});

type AppendOutcome =
  | { readonly _tag: "Appended"; readonly document: string; readonly firstPageIndex: number }
  | { readonly _tag: "Full"; readonly limit: "pages" | "size" };

export function appendToSheet(
  sheet: StoredSheet,
  pages: ReadonlyArray<NotePageJson>,
  focus: boolean,
): AppendOutcome {
  // A blank last page is written on instead of left behind as an empty page before the new ones.
  const kept = isBlankPage(sheet.pages.at(-1)) ? sheet.pages.slice(0, -1) : sheet.pages;
  const firstPageIndex = kept.length;
  if (firstPageIndex + pages.length > NOTE_SHEET_MAX_PAGES) return { _tag: "Full", limit: "pages" };
  const document = JSON.stringify({
    ...sheet,
    current: focus ? firstPageIndex : Math.min(sheet.current, firstPageIndex + pages.length - 1),
    pages: [...kept, ...pages],
  });
  return document.length > NOTE_SHEET_MAX_STORED_CHARS
    ? { _tag: "Full", limit: "size" }
    : { _tag: "Appended", document, firstPageIndex };
}

const pageStrokes = (page: unknown): ReadonlyArray<unknown> =>
  Array.isArray(page) ? page : isRecord(page) && Array.isArray(page.s) ? page.s : [];
const pageItems = (page: unknown): ReadonlyArray<unknown> =>
  isRecord(page) && Array.isArray(page.i) ? page.i : [];
const entryKey = (entry: unknown) => JSON.stringify(entry);

const pageInk = (page: unknown) => [...pageStrokes(page), ...pageItems(page)].map(entryKey);

/**
 * Adds an older version's ink back without dropping current ink, matched by content (no ids).
 * A page merges into its index only when blank or mostly shared; else it is appended unless
 * already wholly present. Null when the result would pass a sheet limit.
 */
export function mergeRestoredSheet(current: StoredSheet, restored: StoredSheet): string | null {
  const pages = [...current.pages];
  const appended: unknown[] = [];
  restored.pages.forEach((page, index) => {
    if (isBlankPage(page)) return;
    const ink = pageInk(page);
    const target = pages[index];
    const targetKeys = new Set(pageInk(target));
    const shared = ink.filter((key) => targetKeys.has(key)).length;
    const related =
      target !== undefined &&
      (isBlankPage(target) || shared * 2 >= Math.min(ink.length, targetKeys.size));
    if (!related) {
      const present = pages.some((other) => {
        const keys = new Set(pageInk(other));
        return ink.every((key) => keys.has(key));
      });
      if (!present) appended.push(page);
      return;
    }
    const strokes = [
      ...pageStrokes(target),
      ...pageStrokes(page).filter((stroke) => !targetKeys.has(entryKey(stroke))),
    ];
    const items = [
      ...pageItems(target),
      ...pageItems(page).filter((item) => !targetKeys.has(entryKey(item))),
    ];
    const fields = { ...(isRecord(page) ? page : {}), ...(isRecord(target) ? target : {}) };
    pages[index] =
      Object.keys(fields).length === 0 && items.length === 0
        ? strokes
        : { ...fields, s: strokes, ...(items.length > 0 ? { i: items } : {}) };
  });
  const merged = [...pages, ...appended];
  if (merged.length > NOTE_SHEET_MAX_PAGES) return null;
  const document = JSON.stringify({ ...current, pages: merged });
  return document.length > NOTE_SHEET_MAX_STORED_CHARS ? null : document;
}

/** Ink as the client can keep it: strokes in its stored form, items by id; unreadable ink drops out. */
const guardedInk = (page: unknown) => {
  const strokes = pageStrokes(page).flatMap((stroke) => {
    const canonical = canonicalNoteStroke(stroke);
    return canonical ? [{ key: entryKey(canonical), entry: canonical as unknown }] : [];
  });
  const items = pageItems(page).flatMap((item) =>
    isRecord(item) && typeof item.id === "string" ? [{ key: `item:${item.id}`, entry: item }] : [],
  );
  return { strokes, items };
};

/**
 * Puts back stored ink that `next` leaves out without naming it as erased, so no save can drop
 * ink by accident: missing ink rejoins the page of `next` sharing the most ink with its page, or
 * comes back as a page at the end. Null when nothing was missing.
 */
export function keepUnerasedInk(
  current: StoredSheet,
  next: StoredSheet,
  erased: ReadonlySet<string>,
): { readonly document: string; readonly kept: number } | null {
  const nextInk = next.pages.map(guardedInk);
  const nextKeys = new Set(
    nextInk.flatMap(({ strokes, items }) => [...strokes, ...items].map(({ key }) => key)),
  );
  const pages = [...next.pages];
  let kept = 0;
  for (const page of current.pages) {
    const ink = guardedInk(page);
    const strokes = ink.strokes
      .filter(({ key, entry }) => !nextKeys.has(key) && !erased.has(noteInkHash(entry)))
      .map(({ entry }) => entry);
    const items = ink.items
      .filter(({ key, entry }) => {
        const id = (entry as { id: string }).id;
        return !nextKeys.has(key) && !erased.has(noteItemTombstone(id));
      })
      .map(({ entry }) => entry);
    if (strokes.length + items.length === 0) continue;
    kept += strokes.length + items.length;
    const keys = new Set([...ink.strokes, ...ink.items].map(({ key }) => key));
    let best = -1;
    let bestShared = 0;
    nextInk.forEach((candidate, index) => {
      const shared = [...candidate.strokes, ...candidate.items].filter(({ key }) =>
        keys.has(key),
      ).length;
      if (shared > bestShared) [best, bestShared] = [index, shared];
    });
    if (best === -1) {
      const fields = isRecord(page) ? page : {};
      pages.push(
        Object.keys(fields).length === 0 && items.length === 0
          ? strokes
          : { ...fields, s: strokes, ...(items.length > 0 ? { i: items } : {}) },
      );
      continue;
    }
    const target = pages[best];
    const targetItems = [...pageItems(target), ...items];
    pages[best] =
      !isRecord(target) && targetItems.length === 0
        ? [...pageStrokes(target), ...strokes]
        : {
            ...(isRecord(target) ? target : {}),
            s: [...pageStrokes(target), ...strokes],
            ...(targetItems.length > 0 ? { i: targetItems } : {}),
          };
  }
  if (kept === 0) return null;
  return { document: JSON.stringify({ ...next, pages }), kept };
}

type DeleteOutcome =
  | {
      readonly _tag: "Deleted";
      readonly document: string;
      readonly removed: number;
      readonly pageCount: number;
      readonly current: number;
    }
  | { readonly _tag: "OutOfRange"; readonly pageCount: number };

/** Removes 0-based pages. Removing every page leaves one blank page, as the client does. */
export function deletePagesFromSheet(
  sheet: StoredSheet,
  pageIndexes: ReadonlyArray<number>,
): DeleteOutcome {
  const remove = new Set(pageIndexes);
  const inRange = (index: number) =>
    Number.isSafeInteger(index) && index >= 0 && index < sheet.pages.length;
  if (remove.size === 0 || ![...remove].every(inRange)) {
    return { _tag: "OutOfRange", pageCount: sheet.pages.length };
  }
  const kept = sheet.pages.filter((_, index) => !remove.has(index));
  const pages = kept.length > 0 ? kept : [[]];
  const removedBefore = [...remove].filter((index) => index < sheet.current).length;
  const current = Math.max(0, Math.min(pages.length - 1, sheet.current - removedBefore));
  return {
    _tag: "Deleted",
    document: JSON.stringify({ ...sheet, current, pages }),
    removed: remove.size,
    pageCount: pages.length,
    current,
  };
}

type ReplaceOutcome =
  | { readonly _tag: "Replaced"; readonly document: string }
  | { readonly _tag: "OutOfRange"; readonly pageCount: number }
  | { readonly _tag: "Full" };

const isAgentStroke = (stroke: unknown) => isRecord(stroke) && stroke.c === NOTE_SHEET_AGENT_INK;
const isAgentItem = (item: unknown) => isRecord(item) && item.a === "a";

/**
 * Swaps one page's agent ink and agent text for `page`'s, keeping the user's handwriting, text,
 * images and PDF background on top, and makes that page current.
 */
export function replacePageInSheet(
  sheet: StoredSheet,
  pageIndex: number,
  page: NotePageJson,
): ReplaceOutcome {
  const old = sheet.pages[pageIndex];
  if (old === undefined) return { _tag: "OutOfRange", pageCount: sheet.pages.length };
  const record = isRecord(old) ? old : {};
  const strokes: ReadonlyArray<unknown> = Array.isArray(old)
    ? old
    : Array.isArray(record.s)
      ? record.s
      : [];
  const items: ReadonlyArray<unknown> = Array.isArray(record.i) ? record.i : [];
  const merged = [...page.i, ...items.filter((item) => !isAgentItem(item))];
  if (merged.length > NOTE_SHEET_MAX_PAGE_ITEMS) return { _tag: "Full" };
  const replaced = {
    ...record,
    s: [...page.s, ...strokes.filter((stroke) => !isAgentStroke(stroke))],
    i: merged,
    n: page.n,
  };
  const document = JSON.stringify({
    ...sheet,
    current: pageIndex,
    pages: sheet.pages.map((entry, index) => (index === pageIndex ? replaced : entry)),
  });
  return document.length > NOTE_SHEET_MAX_STORED_CHARS
    ? { _tag: "Full" }
    : { _tag: "Replaced", document };
}

interface NoteSheetPageSummary {
  readonly index: number;
  readonly title?: string;
  /** Typed text boxes, the agent's and the user's, in page order. */
  readonly typedText: string;
  readonly strokeCount: number;
  readonly hasBackground: boolean;
}

export interface NoteSheetSummary {
  readonly pageCount: number;
  readonly currentPage: number;
  readonly pages: ReadonlyArray<NoteSheetPageSummary>;
}

export function summarizeSheet(sheet: StoredSheet, textLimit = TYPED_TEXT_MAX): NoteSheetSummary {
  return {
    pageCount: sheet.pages.length,
    currentPage: Math.max(0, Math.min(sheet.pages.length - 1, sheet.current)),
    pages: sheet.pages.map((page, index): NoteSheetPageSummary => {
      if (!isRecord(page)) {
        return {
          index,
          typedText: "",
          strokeCount: Array.isArray(page) ? page.length : 0,
          hasBackground: false,
        };
      }
      const items = Array.isArray(page.i) ? page.i : [];
      const typed = items
        .flatMap((item) => (isRecord(item) && typeof item.text === "string" ? [item.text] : []))
        .join("\n");
      const title = typeof page.n === "string" && page.n.trim() !== "" ? page.n : undefined;
      return {
        index,
        ...(title === undefined ? {} : { title }),
        typedText: typed.length > textLimit ? `${typed.slice(0, textLimit)}…` : typed,
        strokeCount: Array.isArray(page.s) ? page.s.length : 0,
        hasBackground: page.b !== undefined && page.b !== null,
      };
    }),
  };
}

const SNIPPET_LEAD = 30;
const SNIPPET_CHARS = 110;

/** The pages whose title or typed text holds every word of `query`, with the text around it. */
export function searchSheet(sheet: StoredSheet, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return summarizeSheet(sheet, Infinity).pages.flatMap((page) => {
    const text = page.typedText.replace(/\s+/g, " ").trim();
    const searched = `${page.title ?? ""} ${text}`.toLowerCase();
    if (!words.every((word) => searched.includes(word))) return [];
    const found = words.map((word) => text.toLowerCase().indexOf(word)).find((at) => at >= 0);
    const from = Math.max(0, (found ?? 0) - SNIPPET_LEAD);
    const cut = text.slice(from, from + SNIPPET_CHARS);
    const snippet = `${from > 0 ? "…" : ""}${cut}${from + SNIPPET_CHARS < text.length ? "…" : ""}`;
    return [{ pageIndex: page.index, ...(page.title ? { title: page.title } : {}), snippet }];
  });
}
