import { useSyncExternalStore } from "react";

import {
  currentPage,
  type NoteSheet,
  type PageStrokes,
  pageExtrasFingerprint,
  parseSheet,
} from "./NoteSheet.logic";

/** The open note sheet, offered to the send path of its thread. Pages default to the current one. */
export interface NoteSheetPageSource {
  /** Cheap; null when the page has no ink. */
  readonly fingerprint: (pageIndex?: number) => string | null;
  readonly render: (pageIndex?: number) => Promise<File>;
  readonly pageCount: () => number;
  /** The server revision this copy builds on; null while it does not sync. */
  readonly syncPoint: () => { readonly revision: number; readonly dirty: boolean } | null;
}

export interface NoteSheetServerSheet {
  readonly revision: number;
  readonly document: string | null;
}

/** Leaves `document` null when `sinceRevision` is current; null when the server can't answer. */
export type FetchNoteSheet = (
  sinceRevision: number | undefined,
) => Promise<NoteSheetServerSheet | null>;

export interface NoteSheetPage {
  readonly file: File;
  readonly fingerprint: string;
  /** The message named this page; it does not count toward the once-per-change rule. */
  readonly named?: true;
}

const sources = new Map<string, NoteSheetPageSource>();
/** The latest server sheet seen for each thread, refreshed while the user types. */
const serverCopies = new Map<string, { readonly revision: number; readonly sheet: NoteSheet }>();
const refreshing = new Map<string, Promise<void>>();
const refreshAgain = new Set<string>();
const lastSentByThread = new Map<string, string>();
const preferenceListeners = new Set<() => void>();

const preferenceKey = (threadKey: string) => `kotrai:note-sheet-autosend:v1:${threadKey}`;

const isNoteSheetPageName = (name: string) => name.startsWith("notes-page-");

/** FNV-1a over every stroke's look and points, so any ink edit changes it. */
export function fingerprintStrokes(strokes: PageStrokes, pageIndex: number): string | null {
  if (strokes.length === 0) return null;
  let hash = 0x811c9dc5;
  const mix = (value: number) => {
    hash = Math.imul(hash ^ (value | 0), 0x01000193);
  };
  const mixText = (text: string) => {
    for (let index = 0; index < text.length; index++) mix(text.charCodeAt(index));
  };
  for (const stroke of strokes) {
    mixText(stroke.tool);
    mixText(stroke.color);
    mix(Math.round(stroke.width * 100));
    mix(stroke.points.length);
    for (const point of stroke.points) {
      mix(Math.round(point.x * 10));
      mix(Math.round(point.y * 10));
      mix(Math.round(point.p * 100));
    }
  }
  return `${pageIndex}:${strokes.length}:${(hash >>> 0).toString(36)}`;
}

/** The fingerprint the open sheet reports for a page, by default its current one. */
export function sheetPageFingerprint(sheet: NoteSheet, pageIndex = sheet.current): string | null {
  const page = sheet.pages[pageIndex] ?? currentPage(sheet);
  const ink = fingerprintStrokes(page.strokes, pageIndex);
  const extras = pageExtrasFingerprint(page);
  return extras === null ? ink : `${ink ?? pageIndex}:${extras}`;
}

/** The 1-based page a message names, as in "check my work on page 3"; null when it names none. */
export function requestedNotePage(text: string): number | null {
  const match = /\bpage\s*(?:#|no\.?\s*|number\s*)?(\d{1,4})\b/i.exec(text);
  const page = match ? Number(match[1]) : 0;
  return page >= 1 ? page : null;
}

/**
 * Which copy of the sheet holds the newest page. Ink this device has not saved wins; otherwise the
 * server copy when it is newer than what this device's open sheet builds on.
 */
export function chooseSendSheet(input: {
  readonly local: { readonly revision: number; readonly dirty: boolean } | "unsynced" | null;
  readonly serverRevision: number | null;
}): "local" | "server" | "none" {
  const { local, serverRevision } = input;
  if (local === "unsynced" || local?.dirty) return "local";
  if (serverRevision !== null && (local === null || serverRevision > local.revision)) {
    return "server";
  }
  return local === null ? "none" : "local";
}

/**
 * Fetches the thread's server sheet in the background so a send never waits on the network: one
 * request at a time, with one more queued when asked again meanwhile. Resolves when it settles.
 */
export function refreshNoteSheetServerCopy(
  threadKey: string,
  fetch: FetchNoteSheet,
): Promise<void> {
  const running = refreshing.get(threadKey);
  if (running) {
    refreshAgain.add(threadKey);
    return running;
  }
  const since =
    sources.get(threadKey)?.syncPoint()?.revision ?? serverCopies.get(threadKey)?.revision;
  const run = fetch(since)
    .then((remote) => {
      if (remote === null) return;
      if (remote.revision === 0) serverCopies.delete(threadKey);
      const sheet = remote.document === null ? null : parseSheet(remote.document);
      if (sheet) serverCopies.set(threadKey, { revision: remote.revision, sheet });
    })
    .catch(() => undefined)
    .finally(() => {
      refreshing.delete(threadKey);
      if (refreshAgain.delete(threadKey)) void refreshNoteSheetServerCopy(threadKey, fetch);
    });
  refreshing.set(threadKey, run);
  return run;
}

/** Starts a fetch after this call, waiting out one already running, and resolves when it settles. */
export async function refreshNoteSheetServerCopyNow(
  threadKey: string,
  fetch: FetchNoteSheet,
): Promise<void> {
  const running = refreshing.get(threadKey);
  if (!running) return refreshNoteSheetServerCopy(threadKey, fetch);
  refreshAgain.add(threadKey);
  await running;
  await refreshing.get(threadKey);
}

/** Whether a send could carry a note page, without the network. */
export function noteSheetMaySend(threadKey: string): boolean {
  return (
    (sources.has(threadKey) || serverCopies.has(threadKey)) && readNoteSheetAutoSend(threadKey)
  );
}

export function shouldAutoAttach(input: {
  readonly enabled: boolean;
  readonly fingerprint: string | null;
  readonly lastSent: string | undefined;
  readonly alreadyAttachedNoteImage: boolean;
}): boolean {
  return (
    input.enabled &&
    input.fingerprint !== null &&
    input.fingerprint !== input.lastSent &&
    !input.alreadyAttachedNoteImage
  );
}

export function registerNoteSheetPageSource(
  threadKey: string,
  source: NoteSheetPageSource,
): () => void {
  sources.set(threadKey, source);
  return () => {
    if (sources.get(threadKey) === source) sources.delete(threadKey);
  };
}

export function readNoteSheetAutoSend(threadKey: string): boolean {
  try {
    return window.localStorage.getItem(preferenceKey(threadKey)) !== "off";
  } catch {
    return true;
  }
}

export function setNoteSheetAutoSend(threadKey: string, enabled: boolean): void {
  try {
    if (enabled) window.localStorage.removeItem(preferenceKey(threadKey));
    else window.localStorage.setItem(preferenceKey(threadKey), "off");
  } catch {
    // Storage unavailable: the toggle keeps its old value.
  }
  for (const listener of preferenceListeners) listener();
}

const subscribePreference = (listener: () => void) => {
  preferenceListeners.add(listener);
  return () => {
    preferenceListeners.delete(listener);
  };
};

export function useNoteSheetAutoSend(threadKey: string): boolean {
  return useSyncExternalStore(subscribePreference, () => readNoteSheetAutoSend(threadKey));
}

/**
 * The page to add to a message, or null when nothing is due: the current page of whichever device
 * edited the sheet last, once per change, or the 1-based `requestedPage` whenever the message names
 * one that exists. Decided without the network, from the open sheet and the last refreshed server
 * copy, so a send without either never waits. A failed render resolves to null.
 */
export function noteSheetPageForSend(
  threadKey: string,
  attachmentNames: ReadonlyArray<string>,
  renderServerSheet: ((sheet: NoteSheet, pageIndex: number) => Promise<File>) | null,
  requestedPage: number | null = null,
): Promise<NoteSheetPage | null> | null {
  const source = sources.get(threadKey);
  const copy = renderServerSheet ? serverCopies.get(threadKey) : undefined;
  if (
    (!source && !copy) ||
    !readNoteSheetAutoSend(threadKey) ||
    attachmentNames.some(isNoteSheetPageName)
  ) {
    return null;
  }
  const choice = chooseSendSheet({
    local: source ? (source.syncPoint() ?? "unsynced") : null,
    serverRevision: copy?.revision ?? null,
  });
  const pageCount =
    choice === "local" && source
      ? source.pageCount()
      : choice === "server" && copy
        ? copy.sheet.pages.length
        : 0;
  const named =
    requestedPage !== null && requestedPage <= pageCount ? requestedPage - 1 : undefined;
  const picked =
    choice === "local" && source
      ? { fingerprint: source.fingerprint(named), render: () => source.render(named) }
      : choice === "server" && copy && renderServerSheet
        ? {
            fingerprint: sheetPageFingerprint(copy.sheet, named),
            render: () => renderServerSheet(copy.sheet, named ?? copy.sheet.current),
          }
        : null;
  if (
    !picked ||
    !shouldAutoAttach({
      enabled: true,
      fingerprint: picked.fingerprint,
      // A page the message names goes again even when it went before.
      lastSent: named === undefined ? lastSentByThread.get(threadKey) : undefined,
      alreadyAttachedNoteImage: false,
    })
  ) {
    return null;
  }
  const fingerprint = picked.fingerprint!;
  return Promise.resolve()
    .then(() => picked.render())
    .then(
      (file) => (named === undefined ? { file, fingerprint } : { file, fingerprint, named: true }),
      () => null,
    );
}

export function markNoteSheetPageSent(threadKey: string, fingerprint: string): void {
  lastSentByThread.set(threadKey, fingerprint);
}
