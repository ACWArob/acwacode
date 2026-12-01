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

/** Two pages are the same page when everything shown on them matches. */
const pageKey = (page: NotePage): string =>
  JSON.stringify([page.strokes, page.items, page.background ?? null, page.title ?? null]);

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
  state: NoteSheetSyncState,
  server: { readonly document: string | null; readonly revision: number },
): NoteSheetLoadResult {
  const reconciled = { baseRevision: server.revision, serverDoc: server.document };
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
    state.localDoc === null ? null : mergeConflictCopy(state.localDoc, server.document);
  if (merged === null) {
    // Too large to merge: keep the ink in front of the user and let the next save win.
    return { state: { ...state, ...reconciled }, decision: { kind: "keep" } };
  }
  return {
    state: { ...reconciled, localDoc: merged, localDirty: true },
    decision: { kind: "merge", document: merged, conflictCopy: server.document },
  };
}

/**
 * For a load an agent's new pages triggered: a merge opens on the page the server marked current
 * (adopting already does). The page is found by its ink, since the merge renumbers pages.
 */
export function landOnServerPage(result: NoteSheetLoadResult): NoteSheetLoadResult {
  if (result.decision.kind !== "merge") return result;
  const merged = parseSheet(result.decision.document);
  const server = parseSheet(result.decision.conflictCopy);
  const target = server?.pages[server.current];
  if (!merged || !target || !pageHasContent(target)) return result;
  const key = pageKey(target);
  const current = merged.pages.findIndex((page) => pageKey(page) === key);
  if (current < 0 || current === merged.current) return result;
  const document = serializeSheet({ ...merged, current });
  if (document === null) return result;
  return {
    state: { ...result.state, localDoc: document },
    decision: { ...result.decision, document },
  };
}

export function onLocalEdit(
  state: NoteSheetSyncState,
  document: string | null,
): NoteSheetSyncState {
  if (document === state.localDoc) return state;
  return { ...state, localDoc: document, localDirty: true };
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

/** Another device saved first: reload, and `onServerLoaded` merges the two. */
export function onSaveConflict(
  state: NoteSheetSyncState,
  currentRevision: number,
): { readonly state: NoteSheetSyncState; readonly reload: boolean } {
  return { state, reload: currentRevision !== state.baseRevision };
}

/** Throttles saves while dirty; `flush` (the page is hiding or unloading) skips the wait. */
export function shouldPush(
  state: NoteSheetSyncState,
  now: number,
  lastPushAt: number | null,
  flush = false,
): NoteSheetPushDecision {
  if (!state.localDirty || state.localDoc === null) return { kind: "idle" };
  if (flush || lastPushAt === null) return { kind: "now" };
  const elapsed = now - lastPushAt;
  return elapsed >= NOTE_SHEET_PUSH_INTERVAL_MS
    ? { kind: "now" }
    : { kind: "wait", ms: NOTE_SHEET_PUSH_INTERVAL_MS - elapsed };
}

/**
 * Appends the other device's (or an agent's) pages with content after the local ones, skipping
 * pages the local sheet already has. Null when the result would be too large to store.
 */
export function mergeConflictCopy(
  localSerialized: string,
  serverSerialized: string,
): string | null {
  const local = parseSheet(localSerialized);
  const server = parseSheet(serverSerialized);
  if (server === null) return localSerialized;
  if (local === null) return serverSerialized;
  const known = new Set(local.pages.map(pageKey));
  const extra = server.pages.filter((page) => {
    if (!pageHasContent(page)) return false;
    const key = pageKey(page);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
  if (extra.length === 0) return localSerialized;
  const pages = [...local.pages, ...extra];
  if (pages.length > MAX_MERGED_PAGES) return null;
  return serializeSheet({ ...local, pages });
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
}

export function parseSyncMeta(raw: string | null): NoteSheetSyncMeta | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { baseRevision, dirty } = value as Record<string, unknown>;
    if (!Number.isSafeInteger(baseRevision) || (baseRevision as number) < 0) return null;
    if (typeof dirty !== "boolean") return null;
    return { baseRevision: baseRevision as number, dirty };
  } catch {
    return null;
  }
}
