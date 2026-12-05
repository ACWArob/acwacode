export interface LassoPoint {
  readonly x: number;
  readonly y: number;
}

export interface LassoStroke {
  readonly points: ReadonlyArray<LassoPoint>;
}

export interface LassoBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** A lasso narrower or flatter than this (page units) circles nothing worth asking about. */
const MIN_AREA = 24;

/** The box a lasso circled, or null for a flick or a tap. */
export function loopArea(path: ReadonlyArray<LassoPoint>): LassoBounds | null {
  const xs = path.map((point) => point.x);
  const ys = path.map((point) => point.y);
  const area = {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
  return area.maxX - area.minX >= MIN_AREA && area.maxY - area.minY >= MIN_AREA ? area : null;
}

export type SelectionHit = "inside" | "handle-se";

export function pointInPolygon(point: LassoPoint, polygon: ReadonlyArray<LassoPoint>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

export function strokesInLasso<T extends LassoStroke>(
  strokes: ReadonlyArray<T>,
  lassoPath: ReadonlyArray<LassoPoint>,
  minInsideFraction = 0.6,
): number[] {
  if (lassoPath.length < 3) return [];
  const selected: number[] = [];
  strokes.forEach((stroke, index) => {
    if (stroke.points.length === 0) return;
    const insideCount = stroke.points.filter((p) => pointInPolygon(p, lassoPath)).length;
    if (insideCount / stroke.points.length >= minInsideFraction) selected.push(index);
  });
  return selected;
}

export function boundsOf(strokes: ReadonlyArray<LassoStroke>): LassoBounds | null {
  let bounds: LassoBounds | null = null;
  for (const stroke of strokes) {
    for (const { x, y } of stroke.points) {
      bounds = bounds
        ? {
            minX: Math.min(bounds.minX, x),
            minY: Math.min(bounds.minY, y),
            maxX: Math.max(bounds.maxX, x),
            maxY: Math.max(bounds.maxY, y),
          }
        : { minX: x, minY: y, maxX: x, maxY: y };
    }
  }
  return bounds;
}

export function translateStrokes<T extends LassoStroke>(
  strokes: ReadonlyArray<T>,
  dx: number,
  dy: number,
): T[] {
  return strokes.map((stroke) => ({
    ...stroke,
    points: stroke.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
  }));
}

export function scaleStrokes<T extends LassoStroke>(
  strokes: ReadonlyArray<T>,
  factor: number,
  origin: LassoPoint,
): T[] {
  return strokes.map((stroke) => ({
    ...stroke,
    points: stroke.points.map((p) => ({
      ...p,
      x: origin.x + (p.x - origin.x) * factor,
      y: origin.y + (p.y - origin.y) * factor,
    })),
  }));
}

export function duplicateStrokes<T extends LassoStroke>(
  strokes: ReadonlyArray<T>,
  offset: LassoPoint,
): T[] {
  return translateStrokes(strokes, offset.x, offset.y);
}

export function cropRect(
  bounds: LassoBounds,
  padding: number,
  pageWidth: number,
  pageHeight: number,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const x = Math.max(0, bounds.minX - padding);
  const y = Math.max(0, bounds.minY - padding);
  const right = Math.min(pageWidth, bounds.maxX + padding);
  const bottom = Math.min(pageHeight, bounds.maxY + padding);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

export function hitTestSelection(
  point: LassoPoint,
  bounds: LassoBounds,
  handleRadius: number,
): SelectionHit | null {
  if (Math.hypot(point.x - bounds.maxX, point.y - bounds.maxY) <= handleRadius) return "handle-se";
  const inside =
    point.x >= bounds.minX &&
    point.x <= bounds.maxX &&
    point.y >= bounds.minY &&
    point.y <= bounds.maxY;
  return inside ? "inside" : null;
}

export interface LassoRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Boxes (text and images) whose centre the lasso encloses. */
export function rectsInLasso(
  rects: ReadonlyArray<LassoRect>,
  lassoPath: ReadonlyArray<LassoPoint>,
): number[] {
  if (lassoPath.length < 3) return [];
  return rects.flatMap((rect, index) =>
    pointInPolygon({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, lassoPath)
      ? [index]
      : [],
  );
}

export function rectsBounds(rects: ReadonlyArray<LassoRect>): LassoBounds | null {
  if (rects.length === 0) return null;
  return {
    minX: Math.min(...rects.map((rect) => rect.x)),
    minY: Math.min(...rects.map((rect) => rect.y)),
    maxX: Math.max(...rects.map((rect) => rect.x + rect.width)),
    maxY: Math.max(...rects.map((rect) => rect.y + rect.height)),
  };
}

export function mergeBounds(a: LassoBounds | null, b: LassoBounds | null): LassoBounds | null {
  if (!a || !b) return a ?? b;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}
