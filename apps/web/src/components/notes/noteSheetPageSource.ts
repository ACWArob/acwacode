import { useSyncExternalStore } from "react";

import {
  currentPage,
  type NoteSheet,
  type PageStrokes,
  pageExtrasFingerprint,
  parseSheet,
} from "./NoteSheet.logic";

/** The open note sheet's current page, offered to the send path of its thread. */
export interface NoteSheetPageSource {
  /** Cheap; null when the page has no ink. */
  readonly fingerprint: () => string | null;
  readonly render: () => Promise<File>;
  /** The server revision this copy builds on; null while it does not sync. */
  readonly syncPoint: () => { readonly revision: number; readonly dirty: boolean } | null;
}

export interface NoteSheetServerSheet {
  readonly revision: number;
  readonly document: string | null;
}

/** The thread's sheet as the server holds it, so ink from another device reaches this send. */
export interface NoteSheetServerCopy {
  /** Leaves `document` null when `sinceRevision` is current; null when the server can't answer. */
  readonly fetch: (sinceRevision: number | undefined) => Promise<NoteSheetServerSheet | null>;
  readonly render: (sheet: NoteSheet) => Promise<File>;
}

export interface NoteSheetPage {
  readonly file: File;
  readonly fingerprint: string;
}

const sources = new Map<string, NoteSheetPageSource>();
/** Server sheets fetched for sends on a device without the sheet open, by thread. */
const serverCopies = new Map<string, { readonly revision: number; readonly sheet: NoteSheet }>();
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

/** The fingerprint the open sheet reports for its current page. */
export function sheetPageFingerprint(sheet: NoteSheet): string | null {
  const page = currentPage(sheet);
  const ink = fingerprintStrokes(page.strokes, sheet.current);
  const extras = pageExtrasFingerprint(page);
  return extras === null ? ink : `${ink ?? sheet.current}:${extras}`;
}

/**
 * Which copy of the sheet holds the newest page. Ink this device has not saved wins; otherwise
 * the server's, which only sends a document when it is newer than the revision asked about.
 */
export function chooseSendSheet(input: {
  readonly local: { readonly revision: number; readonly dirty: boolean } | "unsynced" | null;
  readonly cachedRevision: number | null;
  readonly server: { readonly revision: number; readonly hasDocument: boolean } | null;
}): "local" | "server" | "cached" | "none" {
  const { local, server } = input;
  if (local === "unsynced" || local?.dirty) return "local";
  if (server?.hasDocument) return "server";
  if (local !== null) return "local";
  return server !== null && server.revision === input.cachedRevision ? "cached" : "none";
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

function readNoteSheetAutoSend(threadKey: string): boolean {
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
 * edited the sheet last, once per change. A failed fetch or render resolves to null.
 */
export function noteSheetPageForSend(
  threadKey: string,
  attachmentNames: ReadonlyArray<string>,
  server: NoteSheetServerCopy | null,
): Promise<NoteSheetPage | null> | null {
  const source = sources.get(threadKey);
  if (
    (!source && !server) ||
    !readNoteSheetAutoSend(threadKey) ||
    attachmentNames.some(isNoteSheetPageName)
  ) {
    return null;
  }
  const due = (fingerprint: string | null): fingerprint is string =>
    shouldAutoAttach({
      enabled: true,
      fingerprint,
      lastSent: lastSentByThread.get(threadKey),
      alreadyAttachedNoteImage: false,
    });
  const fromLocal = async (open: NoteSheetPageSource) => {
    const fingerprint = open.fingerprint();
    return due(fingerprint) ? { file: await open.render(), fingerprint } : null;
  };
  const fromSheet = async (sheet: NoteSheet, render: NoteSheetServerCopy["render"]) => {
    const fingerprint = sheetPageFingerprint(sheet);
    return due(fingerprint) ? { file: await render(sheet), fingerprint } : null;
  };
  const resolve = async (): Promise<NoteSheetPage | null> => {
    const sync = source?.syncPoint() ?? null;
    const local = source ? (sync ?? "unsynced") : null;
    const cached = serverCopies.get(threadKey) ?? null;
    const skipFetch = !server || local === "unsynced" || sync?.dirty === true;
    const remote = skipFetch ? null : await server.fetch(sync?.revision ?? cached?.revision);
    const sheet = remote?.document ? parseSheet(remote.document) : null;
    const choice = chooseSendSheet({
      local,
      cachedRevision: cached?.revision ?? null,
      server: remote && { revision: remote.revision, hasDocument: sheet !== null },
    });
    if (choice === "local" && source) return fromLocal(source);
    if (choice === "server" && sheet && remote && server) {
      serverCopies.set(threadKey, { revision: remote.revision, sheet });
      return fromSheet(sheet, server.render);
    }
    if (choice === "cached" && cached && server) return fromSheet(cached.sheet, server.render);
    return null;
  };
  return resolve().catch(() => null);
}

export function markNoteSheetPageSent(threadKey: string, fingerprint: string): void {
  lastSentByThread.set(threadKey, fingerprint);
}
