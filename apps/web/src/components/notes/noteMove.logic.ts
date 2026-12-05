import { hitTestSelection, type LassoBounds, type LassoPoint } from "./noteLasso.logic";
import {
  itemAt,
  type ItemRect,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  type PageStrokes,
  strokeHit,
} from "./NoteSheet.logic";

/** How far apart (page units) two strokes' boxes may be and still move as one group. */
const GROUP_GAP_X = 20;
/** Tighter than the narrowest ruled line, so neighbouring lines of writing stay apart. */
const GROUP_GAP_Y = 10;

export interface MovePick {
  readonly indexes: ReadonlyArray<number>;
  readonly itemIds: ReadonlyArray<string>;
}

/** The stroke `seed` and every stroke chained to it by nearby boxes: a word or a small drawing. */
export function strokeGroup(strokes: PageStrokes, seed: number): number[] {
  const boxes = strokes.map(({ points }) => {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    };
  });
  const group = new Set([seed]);
  // A set also visits the members added while it is being walked.
  for (const member of group) {
    const a = boxes[member]!;
    boxes.forEach((b, index) => {
      if (
        b.minX - a.maxX <= GROUP_GAP_X &&
        a.minX - b.maxX <= GROUP_GAP_X &&
        b.minY - a.maxY <= GROUP_GAP_Y &&
        a.minY - b.maxY <= GROUP_GAP_Y
      ) {
        group.add(index);
      }
    });
  }
  return [...group].sort((a, b) => a - b);
}

/** What the move tool picks at a point, in paint order from the top: text, ink, then images. */
export function pickAt(
  strokes: PageStrokes,
  texts: ReadonlyArray<ItemRect>,
  images: ReadonlyArray<ItemRect>,
  point: LassoPoint,
  reach: number,
): MovePick | null {
  const text = itemAt(texts, point.x, point.y);
  if (text) return { indexes: [], itemIds: [text] };
  const top = strokes.findLastIndex((stroke) => strokeHit(stroke, point.x, point.y, reach));
  if (top >= 0) return { indexes: strokeGroup(strokes, top), itemIds: [] };
  const image = itemAt(images, point.x, point.y);
  return image ? { indexes: [], itemIds: [image] } : null;
}

/**
 * What a move tool press does: resize the selection by its handle, drag it as it is, select the
 * item under the pointer instead, or land on bare paper.
 */
export function movePress(
  current: (MovePick & { readonly bounds: LassoBounds }) | null,
  pick: MovePick | null,
  point: LassoPoint,
  handleRadius: number,
): "resize" | "keep" | "pick" | "empty" {
  const hit = current && hitTestSelection(point, current.bounds, handleRadius);
  if (current && hit === "handle-se") {
    const { minX, minY, maxX, maxY } = current.bounds;
    const toCorner = Math.hypot(point.x - maxX, point.y - maxY);
    // On a tiny selection the handle's reach covers its middle, which must still drag it.
    if (toCorner < Math.hypot(point.x - (minX + maxX) / 2, point.y - (minY + maxY) / 2)) {
      return "resize";
    }
  }
  const inside =
    current !== null &&
    point.x >= current.bounds.minX &&
    point.x <= current.bounds.maxX &&
    point.y >= current.bounds.minY &&
    point.y <= current.bounds.maxY;
  if (!pick) return inside ? "keep" : "empty";
  const selected =
    inside &&
    pick.indexes.every((index) => current.indexes.includes(index)) &&
    pick.itemIds.every((id) => current.itemIds.includes(id));
  return selected ? "keep" : "pick";
}

/** Limits a drag so the selection's middle stays on the page, where it can still be picked up. */
export function clampMove(bounds: LassoBounds, dx: number, dy: number) {
  const x = (bounds.minX + bounds.maxX) / 2;
  const y = (bounds.minY + bounds.maxY) / 2;
  const within = (value: number, middle: number, size: number) =>
    Math.max(Math.min(0, -middle), Math.min(Math.max(0, size - middle), value));
  return { dx: within(dx, x, PAGE_WIDTH), dy: within(dy, y, PAGE_HEIGHT) };
}
