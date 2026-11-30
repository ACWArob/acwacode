import { useSyncExternalStore } from "react";

import type { PageStrokes } from "./NoteSheet.logic";

/** The open note sheet's current page, offered to the send path of its thread. */
export interface NoteSheetPageSource {
  /** Cheap; null when the page has no ink. */
  readonly fingerprint: () => string | null;
  readonly render: () => Promise<File>;
}

export interface NoteSheetPage {
  readonly file: File;
  readonly fingerprint: string;
}

const sources = new Map<string, NoteSheetPageSource>();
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
 * The page to add to a message, or null when nothing is due; the decision is synchronous so a
 * send without an open sheet never waits. A render failure resolves to null.
 */
export function noteSheetPageForSend(
  threadKey: string,
  attachmentNames: ReadonlyArray<string>,
): Promise<NoteSheetPage | null> | null {
  const source = sources.get(threadKey);
  if (!source) return null;
  const fingerprint = source.fingerprint();
  if (
    fingerprint === null ||
    !shouldAutoAttach({
      enabled: readNoteSheetAutoSend(threadKey),
      fingerprint,
      lastSent: lastSentByThread.get(threadKey),
      alreadyAttachedNoteImage: attachmentNames.some(isNoteSheetPageName),
    })
  ) {
    return null;
  }
  return Promise.resolve()
    .then(() => source.render())
    .then(
      (file) => ({ file, fingerprint }),
      () => null,
    );
}

export function markNoteSheetPageSent(threadKey: string, fingerprint: string): void {
  lastSentByThread.set(threadKey, fingerprint);
}
