import { requestedNotePage } from "./noteSheetPageSource";

/** Older than this, the saved sheet is rendered instead. */
export const LIVE_SNAPSHOT_MAX_AGE_MS = 10 * 60_000;

export interface LiveSnapshotInfo {
  readonly pageIndex: number;
  readonly device: string;
  readonly ageMs: number;
}

/** The live snapshot to attach: the message asks to check the work, or names the page on screen. */
export function chooseLiveSnapshot<T extends LiveSnapshotInfo>(
  text: string,
  snapshot: T | null,
): T | null {
  if (!snapshot || snapshot.ageMs > LIVE_SNAPSHOT_MAX_AGE_MS) return null;
  const page = requestedNotePage(text);
  if (page !== null) return page - 1 === snapshot.pageIndex ? snapshot : null;
  return /\bcheck\b/i.test(text) ? snapshot : null;
}

const formatAge = (ageMs: number) => {
  const seconds = Math.max(0, Math.round(ageMs / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.floor(seconds / 60)}m ago`;
};

const LIVE_MARK = "-live · ";

/** Keeps the `notes-page-N` prefix the send path dedupes on and carries the trust label. */
export function liveSnapshotFileName(snapshot: LiveSnapshotInfo): string {
  const page = snapshot.pageIndex + 1;
  return `notes-page-${page}${LIVE_MARK}${snapshot.device} page ${page} · ${formatAge(snapshot.ageMs)}.png`;
}

export function liveSnapshotCaption(name: string): string | null {
  if (!name.startsWith("notes-page-")) return null;
  const at = name.indexOf(LIVE_MARK);
  return at < 0 ? null : name.slice(at + LIVE_MARK.length).replace(/\.png$/, "");
}

/** What the writing device calls itself on the label. */
export function liveSnapshotDevice(userAgent: string, maxTouchPoints: number): string {
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "iPad";
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/Android/.test(userAgent)) return "Tablet";
  if (/Macintosh/.test(userAgent)) return "Mac";
  return "Device";
}

/**
 * Whether this device sends the page it shows. A pen/touch device is the writer from the moment a
 * sheet opens; a desktop sends only after it wrote, so a viewing Mac never replaces the iPad's page.
 */
export function sendsLiveSnapshot(input: {
  readonly touch: boolean;
  readonly wroteHere: boolean;
  readonly change: "open" | "turn" | "ink";
}): boolean {
  return input.change === "ink" || input.touch || input.wroteHere;
}
