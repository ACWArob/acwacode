import { useSyncExternalStore } from "react";

import { addItems, duplicateItems, type NoteStroke, type PageItems } from "./NoteSheet.logic";
import { duplicateStrokes } from "./noteLasso.logic";

/** How far a paste steps aside from an identical copy already at that spot. */
const PASTE_STEP = 32;
const MAX_STEPS = 20;

/** A copied selection, kept for pasting onto any page of any sheet while the app is open. */
export interface NoteClip {
  readonly strokes: ReadonlyArray<NoteStroke>;
  readonly items: PageItems;
  /** The size of the picture also put on the system clipboard, once known. */
  readonly picture: { readonly width: number; readonly height: number } | null;
}

let clip: NoteClip | null = null;
const listeners = new Set<() => void>();

export function setNoteClip(next: NoteClip | null): void {
  clip = next;
  for (const listener of listeners) listener();
}

export const readNoteClip = () => clip;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useNoteClip = () => useSyncExternalStore(subscribe, readNoteClip, readNoteClip);

const near = (a: number, b: number) => Math.abs(a - b) < 1;

/**
 * The page with the clip added where it was copied from, stepped aside while that spot already
 * holds the same thing. Null when the page cannot take more items.
 */
export function pasteClip(
  page: { readonly strokes: ReadonlyArray<NoteStroke>; readonly items: PageItems },
  copied: NoteClip,
  newId: () => string,
) {
  const taken = (by: number) =>
    copied.strokes.some((stroke) => {
      const start = stroke.points[0]!;
      return page.strokes.some(
        (other) =>
          other.points.length === stroke.points.length &&
          near(other.points[0]!.x, start.x + by) &&
          near(other.points[0]!.y, start.y + by),
      );
    }) ||
    copied.items.some((item) =>
      page.items.some(
        (other) =>
          other.kind === item.kind && near(other.x, item.x + by) && near(other.y, item.y + by),
      ),
    );
  let step = 0;
  while (step < MAX_STEPS && taken(step * PASTE_STEP)) step += 1;
  const offset = { x: step * PASTE_STEP, y: step * PASTE_STEP };
  // A pasted box is the user's own, so an agent rewriting the page leaves it.
  const added = duplicateItems(copied.items, offset, newId).map((item) =>
    item.kind === "text" ? { ...item, author: "me" as const } : item,
  );
  const items = added.length === 0 ? page.items : addItems(page.items, added);
  if (added.length > 0 && items === page.items) return null;
  const strokes = [...page.strokes, ...duplicateStrokes(copied.strokes, offset)];
  return {
    content: { strokes, items },
    indexes: strokes.map((_, index) => index).slice(page.strokes.length),
    itemIds: added.map((item) => item.id),
  };
}
