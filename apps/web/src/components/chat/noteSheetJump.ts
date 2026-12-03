import type { NoteSheetPagesReference } from "@t3tools/shared/toolOutput";
import { useSyncExternalStore } from "react";

/** "Page 4" or "Pages 4–5" for pages an agent added; indexes are 0-based, labels 1-based. */
export function noteSheetPagesLabel(
  pages: Pick<NoteSheetPagesReference, "firstPageIndex" | "pageCount">,
): string {
  const first = pages.firstPageIndex + 1;
  if (pages.pageCount <= 1) return `Page ${first}`;
  return `Pages ${first}–${first + pages.pageCount - 1}`;
}

/** A page the sheet should show next; `revision` is the sheet revision that has the page. */
export interface NoteSheetJumpRequest {
  readonly pageIndex: number;
  readonly revision: number;
  /** Epoch ms after which an unshown request is dropped; unset waits for the page. */
  readonly expiresAt?: number;
}

/** What a sheet holding `pageCount` pages does with a request. */
export function noteSheetJumpStep(
  request: NoteSheetJumpRequest,
  pageCount: number,
  now: number,
): "show" | "wait" | "fetch" | "drop" {
  if (request.expiresAt !== undefined && now > request.expiresAt) return "drop";
  if (request.pageIndex < pageCount) return "show";
  // A remote turn names a page the server has, so a copy without it is behind.
  return request.expiresAt === undefined ? "wait" : "fetch";
}

const requests = new Map<string, NoteSheetJumpRequest>();
const listeners = new Set<() => void>();

const publish = () => {
  for (const listener of listeners) listener();
};

/** Asks the sheet of `threadKey` (`scopedThreadKey(threadRef)`) to show a page once it can. */
export function requestNoteSheetJump(threadKey: string, request: NoteSheetJumpRequest): void {
  requests.set(threadKey, request);
  publish();
}

/** Clears the request once the sheet has shown the page; a newer request stays. */
export function clearNoteSheetJump(threadKey: string, request: NoteSheetJumpRequest): void {
  if (requests.get(threadKey) !== request) return;
  requests.delete(threadKey);
  publish();
}

export function readNoteSheetJump(threadKey: string): NoteSheetJumpRequest | null {
  return requests.get(threadKey) ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The pending page request for the thread's sheet, or null. */
export function useNoteSheetJump(threadKey: string): NoteSheetJumpRequest | null {
  const read = () => readNoteSheetJump(threadKey);
  return useSyncExternalStore(subscribe, read, read);
}

/** A request no sheet picked up by then is dropped, so a much later open does not turn the page. */
const BLANK_PAGE_REQUEST_TTL_MS = 30_000;
const blankPageRequests = new Map<string, number>();

/** Asks the sheet of `threadKey` to open on a blank page once it has loaded. */
export function requestNoteSheetBlankPage(threadKey: string): void {
  blankPageRequests.set(threadKey, Date.now());
  publish();
}

/** Consumes the request; true when it is still recent enough to act on. */
export function takeNoteSheetBlankPage(threadKey: string): boolean {
  const requestedAt = blankPageRequests.get(threadKey);
  if (requestedAt === undefined) return false;
  blankPageRequests.delete(threadKey);
  publish();
  return Date.now() - requestedAt < BLANK_PAGE_REQUEST_TTL_MS;
}

export function useNoteSheetBlankPageRequest(threadKey: string): boolean {
  const read = () => blankPageRequests.has(threadKey);
  return useSyncExternalStore(subscribe, read, read);
}
