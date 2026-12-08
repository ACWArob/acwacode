import { type NotePage, pageHasContent, parseSheet, serializeSheet } from "./NoteSheet.logic";

/** Saves go out at most this often while the sheet keeps changing. */
export const NOTE_SHEET_PUSH_INTERVAL_MS = 3_000;
// parseSheet rejects sheets with more pages, so a merge must not produce one.
const MAX_MERGED_PAGES = 200;

export interface NoteSheetSyncState {
  /** The working copy this device shows and stores. */
  readonly localDoc: string | null;
  /** The working copy has edits the server has not acknowledged. */
  readonly localDirty: boolean;
  /** The server revision the working copy was last reconciled with. */
  readonly baseRevision: number;
  readonly serverDoc: string | null;
  /** A merge with this server revision would not fit, so saving is held until something changes. */
  readonly blockedRevision?: number;
}

export type NoteSheetLoadDecision =
  /** Replace the working copy with the server document. */
  | { readonly kind: "adopt"; readonly document: string }
  /** The working copy stays as it is. */
  | { readonly kind: "keep" }
  /** Both sides changed: `document` is the local sheet with the other device's pages appended. */
  | { readonly kind: "merge"; readonly document: string; readonly conflictCopy: string };

export interface NoteSheetLoadResult {
  readonly state: NoteSheetSyncState;
  readonly decision: NoteSheetLoadDecision;
}

export type NoteSheetPushDecision =
  | { readonly kind: "idle" }
  | { readonly kind: "now" }
  | { readonly kind: "wait"; readonly ms: number };

/** A sheet with no ink, text, images or PDF pages yet; adopting over it loses nothing. */
function isBlankDocument(document: string | null): boolean {
  if (document === null) return true;
  const sheet = parseSheet(document);
  return sheet === null || !sheet.pages.some(pageHasContent);
}

/** With no record of an earlier sync, existing ink counts as unsynced so it is merged, not replaced. */
export function initialSyncState(
  localDoc: string | null,
  stored: { readonly baseRevision: number; readonly dirty: boolean } | null,
): NoteSheetSyncState {
  return {
    localDoc,
    localDirty: stored?.dirty ?? !isBlankDocument(localDoc),
    baseRevision: stored?.baseRevision ?? 0,
    serverDoc: null,
  };
}

export function onServerLoaded(
  loadedOver: NoteSheetSyncState,
  server: { readonly document: string | null; readonly revision: number },
): NoteSheetLoadResult {
  const { blockedRevision: _blocked, ...state } = loadedOver;
  const reconciled = { baseRevision: server.revision, serverDoc: server.document };
  if (state.localDirty && state.localDoc === null) {
    // Unsaved ink too large to write down exists only on screen; adopting would erase it.
    return { state: { ...state, blockedRevision: server.revision }, decision: { kind: "keep" } };
  }
  if (server.document === null) {
    // Nothing saved yet: whatever this device has is the first version to push.
    return {
      state: { ...state, ...reconciled, localDirty: !isBlankDocument(state.localDoc) },
      decision: { kind: "keep" },
    };
  }
  if (server.document === state.localDoc) {
    return { state: { ...state, ...reconciled, localDirty: false }, decision: { kind: "keep" } };
  }
  // A viewer's own page turn is not worth replacing when the writer saved nothing new.
  if (
    !state.localDirty &&
    server.revision === state.baseRevision &&
    server.document === state.serverDoc
  ) {
    return { state: { ...state, ...reconciled }, decision: { kind: "keep" } };
  }
  if (!state.localDirty || isBlankDocument(state.localDoc)) {
    return {
      state: { ...reconciled, localDoc: server.document, localDirty: false },
      decision: { kind: "adopt", document: server.document },
    };
  }
  if (server.revision === state.baseRevision) {
    return { state: { ...state, ...reconciled }, decision: { kind: "keep" } };
  }
  const merged =
    state.localDoc === null ? null : mergeSheets(state.serverDoc, state.localDoc, server.document);
  if (merged === null) {
    // Too large to merge: keep this device's ink, but never save it over the other device's pages.
    return {
      // serverDoc stays the real merge base, or the next merge would read server pages as deleted.
      state: { ...state, blockedRevision: server.revision },
      decision: { kind: "keep" },
    };
  }
  return {
    state: { ...reconciled, localDoc: merged, localDirty: true },
    decision: { kind: "merge", document: merged, conflictCopy: server.document },
  };
}

export function onLocalEdit(
  state: NoteSheetSyncState,
  document: string | null,
): NoteSheetSyncState {
  if (document === state.localDoc) return state;
  const { blockedRevision: _blocked, ...rest } = state;
  return { ...rest, localDoc: document, localDirty: true };
}

/**
 * A page turn or display change. Only this device's own edits make the sheet save, so a device
 * that is only viewing never writes over the one being written on.
 */
export function onViewChange(
  state: NoteSheetSyncState,
  document: string | null,
): NoteSheetSyncState {
  if (document === state.localDoc) return state;
  if (state.localDirty) return onLocalEdit(state, document);
  return { ...state, localDoc: document };
}

/** `pushed` is the document that was sent; edits made while it was in flight stay dirty. */
export function onSaveOk(
  state: NoteSheetSyncState,
  saved: { readonly revision: number; readonly pushed: string },
): NoteSheetSyncState {
  return {
    localDoc: state.localDoc,
    localDirty: state.localDoc !== saved.pushed,
    baseRevision: saved.revision,
    serverDoc: saved.pushed,
  };
}

/** Throttles saves while dirty; `flush` (the page is hiding or unloading) skips the wait. */
export function shouldPush(
  state: NoteSheetSyncState,
  now: number,
  lastPushAt: number | null,
  flush = false,
): NoteSheetPushDecision {
  if (!state.localDirty || state.localDoc === null || state.blockedRevision !== undefined) {
    return { kind: "idle" };
  }
  if (flush || lastPushAt === null) return { kind: "now" };
  const elapsed = now - lastPushAt;
  return elapsed >= NOTE_SHEET_PUSH_INTERVAL_MS
    ? { kind: "now" }
    : { kind: "wait", ms: NOTE_SHEET_PUSH_INTERVAL_MS - elapsed };
}

const entryKey = (entry: unknown): string => JSON.stringify(entry);
const contentKeys = (page: NotePage): Set<string> =>
  new Set([...page.strokes.map(entryKey), ...page.items.map(entryKey)]);
const sameContent = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

/** The index of the page sharing the most strokes and items with `keys`, or -1. */
function bestMatch(
  keys: Set<string>,
  candidates: ReadonlyArray<Set<string>>,
  taken?: ReadonlySet<number>,
): number {
  let best = -1;
  let bestShared = 0;
  candidates.forEach((other, index) => {
    if (taken?.has(index)) return;
    let shared = 0;
    for (const key of keys) if (other.has(key)) shared += 1;
    if (shared > bestShared) {
      best = index;
      bestShared = shared;
    }
  });
  return best;
}

/** Local entries minus what the server erased, then what the server added. */
function mergeEntries<Entry>(
  base: ReadonlyArray<Entry> | undefined,
  local: ReadonlyArray<Entry>,
  server: ReadonlyArray<Entry>,
): Entry[] {
  const baseKeys = new Set((base ?? []).map(entryKey));
  const localKeys = new Set(local.map(entryKey));
  const serverKeys = new Set(server.map(entryKey));
  return [
    ...local.filter((entry) => {
      const key = entryKey(entry);
      return !baseKeys.has(key) || serverKeys.has(key);
    }),
    ...server.filter((entry) => {
      const key = entryKey(entry);
      return !localKeys.has(key) && !baseKeys.has(key);
    }),
  ];
}

function mergePage(base: NotePage | undefined, local: NotePage, server: NotePage): NotePage {
  const items = mergeEntries(base?.items, local.items, server.items);
  // A text box both devices edited keeps both versions; ids must stay unique for rendering.
  const ids = new Set<string>();
  const uniqueItems = items.map((item) => {
    let id = item.id;
    while (ids.has(id)) id = `${id}-copy`;
    ids.add(id);
    return id === item.id ? item : { ...item, id };
  });
  const localTitleChanged = local.title !== base?.title;
  const title = localTitleChanged ? local.title : server.title;
  const background = local.background ?? server.background;
  const { background: _background, title: _title, ...rest } = local;
  return {
    ...rest,
    strokes: mergeEntries(base?.strokes, local.strokes, server.strokes),
    items: uniqueItems,
    ...(background ? { background } : {}),
    ...(title ? { title } : {}),
  };
}

/**
 * Three-way merge of two devices' sheets against `base`, the server copy both started from (null
 * when unknown). Pages are matched by shared ink, so ink both drew on one page lands on that page;
 * a page one side deleted stays deleted only when the other side left it unchanged. Null when the
 * result would be too large to store.
 */
export function mergeSheets(
  baseSerialized: string | null,
  localSerialized: string,
  serverSerialized: string,
): string | null {
  const local = parseSheet(localSerialized);
  const server = parseSheet(serverSerialized);
  if (server === null) return localSerialized;
  if (local === null) return serverSerialized;
  const base = parseSheet(baseSerialized);
  const basePages = base?.pages ?? [];
  const baseKeys = basePages.map(contentKeys);
  const localKeys = local.pages.map(contentKeys);
  const serverKeys = server.pages.map(contentKeys);
  const origin = (keys: Set<string>) => (base ? bestMatch(keys, baseKeys) : -1);
  const localOrigin = localKeys.map(origin);
  const serverOrigin = serverKeys.map(origin);

  const partner = new Map<number, number>();
  const takenLocal = new Set<number>();
  server.pages.forEach((_, serverIndex) => {
    let match = bestMatch(serverKeys[serverIndex]!, localKeys, takenLocal);
    if (match < 0 && serverOrigin[serverIndex]! >= 0) {
      match = localOrigin.findIndex(
        (from, index) => from === serverOrigin[serverIndex] && !takenLocal.has(index),
      );
    }
    // Both devices started writing on the same blank page, and neither added or removed pages.
    const blankBase = basePages[serverIndex];
    if (
      match < 0 &&
      local.pages.length === basePages.length &&
      server.pages.length === basePages.length &&
      blankBase &&
      !pageHasContent(blankBase) &&
      serverIndex < local.pages.length &&
      !takenLocal.has(serverIndex) &&
      localOrigin[serverIndex]! < 0
    ) {
      match = serverIndex;
    }
    if (match < 0) return;
    partner.set(match, serverIndex);
    takenLocal.add(match);
  });

  // A cleared page loses its ink-based origin, so only a sheet that got shorter deleted pages.
  const deletedOn = (origins: ReadonlyArray<number>, from: number) =>
    from >= 0 && origins.length < basePages.length && !origins.includes(from);
  const pages: NotePage[] = [];
  local.pages.forEach((page, localIndex) => {
    const serverIndex = partner.get(localIndex);
    if (serverIndex !== undefined) {
      const from =
        localOrigin[localIndex]! >= 0 ? localOrigin[localIndex]! : serverOrigin[serverIndex]!;
      const basePage = from >= 0 ? basePages[from] : undefined;
      pages.push(mergePage(basePage, page, server.pages[serverIndex]!));
      return;
    }
    const from = localOrigin[localIndex]!;
    // The server deleted this page and this device never changed it.
    if (deletedOn(serverOrigin, from) && sameContent(localKeys[localIndex]!, baseKeys[from]!))
      return;
    pages.push(page);
  });
  const appended = new Set<string>();
  server.pages.forEach((page, serverIndex) => {
    if ([...partner.values()].includes(serverIndex) || !pageHasContent(page)) return;
    const from = serverOrigin[serverIndex]!;
    // This device deleted the page and the server never changed it.
    if (deletedOn(localOrigin, from) && sameContent(serverKeys[serverIndex]!, baseKeys[from]!))
      return;
    const key = entryKey([...serverKeys[serverIndex]!].sort());
    if (appended.has(key)) return;
    appended.add(key);
    pages.push(page);
  });

  if (pages.length === 0) pages.push(local.pages[0]!);
  if (pages.length > MAX_MERGED_PAGES) return null;
  const current = Math.min(local.current, pages.length - 1);
  const merged = serializeSheet({ ...local, pages, current });
  return merged === localSerialized ? localSerialized : merged;
}

/** Encodes in chunks, since spreading a whole PDF into `fromCharCode` overflows the stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(chunks.join(""));
}

export interface NoteSheetSyncMeta {
  readonly baseRevision: number;
  readonly dirty: boolean;
  /** Erased-ink hashes no save has carried yet, so a reload never brings that ink back. */
  readonly erased: ReadonlyArray<string>;
}

export function parseSyncMeta(raw: string | null): NoteSheetSyncMeta | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { baseRevision, dirty, erased } = value as Record<string, unknown>;
    if (!Number.isSafeInteger(baseRevision) || (baseRevision as number) < 0) return null;
    if (typeof dirty !== "boolean") return null;
    const hashes = Array.isArray(erased)
      ? erased.filter((hash): hash is string => typeof hash === "string")
      : [];
    return { baseRevision: baseRevision as number, dirty, erased: hashes };
  } catch {
    return null;
  }
}
