export type Point = { readonly x: number; readonly y: number };

export type Shape =
  | { readonly kind: "line"; readonly from: Point; readonly to: Point }
  | {
      readonly kind: "rectangle";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: "ellipse";
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
    }
  | { readonly kind: "triangle"; readonly a: Point; readonly b: Point; readonly c: Point }
  | { readonly kind: "arrow"; readonly from: Point; readonly to: Point };

const MIN_POINTS = 8;
const MIN_PATH_LENGTH = 24;
const FINE_SAMPLES = 64;
const COARSE_SAMPLES = 32;
const LINE_MAX_DEVIATION = 0.06;
const LINE_MIN_STRAIGHTNESS = 0.8;
const AXIS_SNAP_RADIANS = (5 * Math.PI) / 180;
const CLOSED_MAX_GAP = 0.15;
const MIN_CLOSED_EXTENT = 12;
const MIN_CLOSED_ASPECT = 0.12;
const WINDING_RANGE = [0.85, 1.2] as const;
const CORNER_TOLERANCE = 0.06;
const FLAT_CORNER_RADIANS = (150 * Math.PI) / 180;
const RIGHT_ANGLE_SLACK = (25 * Math.PI) / 180;
const MIN_TRIANGLE_ANGLE = (20 * Math.PI) / 180;
const MIN_TRIANGLE_SIDE = 0.12;
const POLYGON_MEAN_ERROR = 0.04;
const POLYGON_MAX_ERROR = 0.12;
const ELLIPSE_MEAN_RANGE = [0.9, 1.1] as const;
const ELLIPSE_MAX_STD = 0.1;
const ELLIPSE_RADIUS_RANGE = [0.7, 1.3] as const;
const ARROW_SHAFT_MAX_DEVIATION = 0.07;
const ARROW_TAIL_MIN_LENGTH = 0.15;
const ARROW_TAIL_MAX_LENGTH = 1.1;
const ARROW_TAIL_MAX_REACH = 0.45;
const ARROW_TAIL_MIN_SPREAD = 0.06;
const ARROW_HEAD_ANGLE = (28 * Math.PI) / 180;
const ARROW_HEAD_MIN = 10;
const ARROW_HEAD_MAX = 30;
const ARROW_HEAD_RATIO = 0.2;

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pathLength(points: ReadonlyArray<Point>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1]!, points[i]!);
  return total;
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return dist(p, { x: a.x + dx * t, y: a.y + dy * t });
}

function distToPolyline(p: Point, vertices: ReadonlyArray<Point>, closed: boolean): number {
  let best = Infinity;
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    best = Math.min(best, distToSegment(p, vertices[i]!, vertices[(i + 1) % vertices.length]!));
  }
  return best;
}

function resample(points: ReadonlyArray<Point>, count: number): Point[] {
  const step = pathLength(points) / (count - 1);
  const out: Point[] = [points[0]!];
  let prev = points[0]!;
  let carried = 0;
  let i = 1;
  while (i < points.length && out.length < count) {
    const cur = points[i]!;
    const d = dist(prev, cur);
    if (d > 0 && carried + d >= step) {
      const t = (step - carried) / d;
      prev = { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t };
      out.push(prev);
      carried = 0;
    } else {
      carried += d;
      prev = cur;
      i++;
    }
  }
  while (out.length < count) out.push(points[points.length - 1]!);
  return out;
}

function boundsOf(points: ReadonlyArray<Point>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function simplify(points: ReadonlyArray<Point>, tolerance: number): Point[] {
  const keep = points.map((_, i) => i === 0 || i === points.length - 1);
  const mark = (start: number, end: number): void => {
    let worst = 0;
    let at = -1;
    for (let i = start + 1; i < end; i++) {
      const d = distToSegment(points[i]!, points[start]!, points[end]!);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0 && worst > tolerance) {
      keep[at] = true;
      mark(start, at);
      mark(at, end);
    }
  };
  mark(0, points.length - 1);
  return points.filter((_, i) => keep[i]);
}

function interiorAngle(prev: Point, vertex: Point, next: Point): number {
  const ax = prev.x - vertex.x;
  const ay = prev.y - vertex.y;
  const bx = next.x - vertex.x;
  const by = next.y - vertex.y;
  const denom = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (denom < 1e-9) return Math.PI;
  return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / denom)));
}

function snapToAxis(from: Point, to: Point): { from: Point; to: Point } {
  const angle = Math.atan2(Math.abs(to.y - from.y), Math.abs(to.x - from.x));
  if (angle <= AXIS_SNAP_RADIANS) {
    const y = (from.y + to.y) / 2;
    return { from: { x: from.x, y }, to: { x: to.x, y } };
  }
  if (angle >= Math.PI / 2 - AXIS_SNAP_RADIANS) {
    const x = (from.x + to.x) / 2;
    return { from: { x, y: from.y }, to: { x, y: to.y } };
  }
  return { from, to };
}

function windingFraction(points: ReadonlyArray<Point>): number {
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  let total = 0;
  let prev = Math.atan2(points[0]!.y - cy, points[0]!.x - cx);
  for (let i = 1; i < points.length; i++) {
    const cur = Math.atan2(points[i]!.y - cy, points[i]!.x - cx);
    let delta = cur - prev;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    total += delta;
    prev = cur;
  }
  return Math.abs(total) / (2 * Math.PI);
}

function recognizeLine(fine: ReadonlyArray<Point>, coarseLength: number): Shape | null {
  const from = fine[0]!;
  const to = fine[fine.length - 1]!;
  const chord = dist(from, to);
  if (chord < MIN_PATH_LENGTH * 0.75 || chord / coarseLength < LINE_MIN_STRAIGHTNESS) return null;
  let worst = 0;
  for (const p of fine) worst = Math.max(worst, distToSegment(p, from, to));
  if (worst / chord > LINE_MAX_DEVIATION) return null;
  return { kind: "line", ...snapToAxis(from, to) };
}

function recognizeArrow(fine: ReadonlyArray<Point>): Shape | null {
  const from = fine[0]!;
  let tipIndex = 0;
  let far = 0;
  fine.forEach((p, i) => {
    const d = dist(from, p);
    if (d > far) {
      far = d;
      tipIndex = i;
    }
  });
  if (tipIndex < MIN_POINTS || tipIndex > fine.length - 4) return null;
  const tip = fine[tipIndex]!;
  const shaft = fine.slice(0, tipIndex + 1);
  const tail = fine.slice(tipIndex);
  const chord = far;
  if (chord < MIN_PATH_LENGTH) return null;
  if (pathLength(shaft) > chord * 1.08) return null;
  for (const p of shaft) {
    if (distToSegment(p, from, tip) / chord > ARROW_SHAFT_MAX_DEVIATION) return null;
  }
  const tailLength = pathLength(tail) / chord;
  if (tailLength < ARROW_TAIL_MIN_LENGTH || tailLength > ARROW_TAIL_MAX_LENGTH) return null;
  const ux = (tip.x - from.x) / chord;
  const uy = (tip.y - from.y) / chord;
  let spread = 0;
  let behind = 0;
  for (const p of tail) {
    if (dist(p, tip) / chord > ARROW_TAIL_MAX_REACH) return null;
    const along = ((p.x - tip.x) * ux + (p.y - tip.y) * uy) / chord;
    if (along > 0.05) return null;
    behind = Math.max(behind, -along);
    spread = Math.max(spread, Math.abs((p.x - tip.x) * -uy + (p.y - tip.y) * ux) / chord);
  }
  if (spread < ARROW_TAIL_MIN_SPREAD || behind < ARROW_TAIL_MIN_SPREAD) return null;
  return { kind: "arrow", ...snapToAxis(from, tip) };
}

function removeFlatCorners(vertices: ReadonlyArray<Point>): Point[] {
  const out = [...vertices];
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const angle = interiorAngle(
        out[(i + out.length - 1) % out.length]!,
        out[i]!,
        out[(i + 1) % out.length]!,
      );
      if (angle > FLAT_CORNER_RADIANS) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function polygonFit(fine: ReadonlyArray<Point>, polygon: ReadonlyArray<Point>, diag: number) {
  let sum = 0;
  let worst = 0;
  for (const p of fine) {
    const d = distToPolyline(p, polygon, true);
    sum += d;
    worst = Math.max(worst, d);
  }
  return sum / fine.length / diag <= POLYGON_MEAN_ERROR && worst / diag <= POLYGON_MAX_ERROR;
}

function recognizeClosed(fine: ReadonlyArray<Point>, coarseLength: number): Shape | null {
  if (dist(fine[0]!, fine[fine.length - 1]!) / coarseLength > CLOSED_MAX_GAP) return null;
  const box = boundsOf(fine);
  if (Math.min(box.width, box.height) < MIN_CLOSED_EXTENT) return null;
  if (Math.min(box.width, box.height) / Math.max(box.width, box.height) < MIN_CLOSED_ASPECT) {
    return null;
  }
  const winding = windingFraction(fine);
  if (winding < WINDING_RANGE[0] || winding > WINDING_RANGE[1]) return null;

  const diag = Math.hypot(box.width, box.height);
  let vertices = simplify(fine, diag * CORNER_TOLERANCE);
  if (vertices.length > 3 && dist(vertices[0]!, vertices[vertices.length - 1]!) < diag * 0.1) {
    vertices = vertices.slice(0, -1);
  }
  const corners = removeFlatCorners(vertices);

  if (corners.length === 3) {
    const [a, b, c] = corners as [Point, Point, Point];
    const perimeter = dist(a, b) + dist(b, c) + dist(c, a);
    const sidesOk = [dist(a, b), dist(b, c), dist(c, a)].every(
      (side) => side / perimeter >= MIN_TRIANGLE_SIDE,
    );
    const anglesOk = [interiorAngle(c, a, b), interiorAngle(a, b, c), interiorAngle(b, c, a)].every(
      (angle) => angle >= MIN_TRIANGLE_ANGLE,
    );
    if (sidesOk && anglesOk && polygonFit(fine, corners, diag)) {
      return { kind: "triangle", a, b, c };
    }
  }

  if (corners.length === 4) {
    const rightAngles = corners.every(
      (corner, i) =>
        Math.abs(
          interiorAngle(corners[(i + 3) % 4]!, corner, corners[(i + 1) % 4]!) - Math.PI / 2,
        ) <= RIGHT_ANGLE_SLACK,
    );
    const outline = [
      { x: box.minX, y: box.minY },
      { x: box.maxX, y: box.minY },
      { x: box.maxX, y: box.maxY },
      { x: box.minX, y: box.maxY },
    ];
    if (rightAngles && polygonFit(fine, outline, diag)) {
      return { kind: "rectangle", x: box.minX, y: box.minY, width: box.width, height: box.height };
    }
  }

  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const rx = box.width / 2;
  const ry = box.height / 2;
  const radii = fine.map((p) => Math.hypot((p.x - cx) / rx, (p.y - cy) / ry));
  const mean = radii.reduce((sum, r) => sum + r, 0) / radii.length;
  const variance = radii.reduce((sum, r) => sum + (r - mean) ** 2, 0) / radii.length;
  if (
    mean >= ELLIPSE_MEAN_RANGE[0] &&
    mean <= ELLIPSE_MEAN_RANGE[1] &&
    Math.sqrt(variance) <= ELLIPSE_MAX_STD &&
    radii.every((r) => r >= ELLIPSE_RADIUS_RANGE[0] && r <= ELLIPSE_RADIUS_RANGE[1])
  ) {
    return { kind: "ellipse", cx, cy, rx, ry };
  }
  return null;
}

export function recognizeShape(points: ReadonlyArray<Point>): Shape | null {
  if (points.length < MIN_POINTS || pathLength(points) < MIN_PATH_LENGTH) return null;
  const fine = resample(points, FINE_SAMPLES);
  const coarseLength = pathLength(resample(points, COARSE_SAMPLES));
  return (
    recognizeLine(fine, coarseLength) ?? recognizeArrow(fine) ?? recognizeClosed(fine, coarseLength)
  );
}

function polyline(vertices: ReadonlyArray<Point>, closed: boolean, spacing: number): Point[] {
  const out: Point[] = [];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    const steps = Math.max(1, Math.ceil(dist(a, b) / spacing));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  out.push(closed ? vertices[0]! : vertices[vertices.length - 1]!);
  return out;
}

function arrowVertices(from: Point, to: Point): Point[] {
  const length = dist(from, to);
  if (length < 1e-9) return [from, to];
  const head = Math.min(Math.max(length * ARROW_HEAD_RATIO, ARROW_HEAD_MIN), ARROW_HEAD_MAX);
  const back = Math.atan2(from.y - to.y, from.x - to.x);
  const wing = (offset: number): Point => ({
    x: to.x + head * Math.cos(back + offset),
    y: to.y + head * Math.sin(back + offset),
  });
  return [from, to, wing(ARROW_HEAD_ANGLE), to, wing(-ARROW_HEAD_ANGLE)];
}

export function shapeToPoints(shape: Shape, spacing = 6): ReadonlyArray<Point> {
  const step = Math.max(1, spacing);
  switch (shape.kind) {
    case "line":
      return polyline([shape.from, shape.to], false, step);
    case "arrow":
      return polyline(arrowVertices(shape.from, shape.to), false, step);
    case "triangle":
      return polyline([shape.a, shape.b, shape.c], true, step);
    case "rectangle":
      return polyline(
        [
          { x: shape.x, y: shape.y },
          { x: shape.x + shape.width, y: shape.y },
          { x: shape.x + shape.width, y: shape.y + shape.height },
          { x: shape.x, y: shape.y + shape.height },
        ],
        true,
        step,
      );
    case "ellipse": {
      const { cx, cy, rx, ry } = shape;
      const h = ((rx - ry) / (rx + ry)) ** 2;
      const circumference = Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
      const count = Math.max(12, Math.ceil(circumference / step));
      const out: Point[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * i) / count;
        out.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
      }
      out.push(out[0]!);
      return out;
    }
  }
}

export function isHoldGesture(
  samples: ReadonlyArray<{ x: number; y: number; t: number }>,
  holdMs = 450,
  radius = 6,
): boolean {
  const last = samples[samples.length - 1];
  if (!last) return false;
  const cutoff = last.t - holdMs;
  let anchor = -1;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i]!.t <= cutoff) anchor = i;
    else break;
  }
  if (anchor < 0) return false;
  for (let i = anchor; i < samples.length; i++) {
    if (dist(samples[i]!, last) > radius) return false;
  }
  for (let i = 0; i < anchor; i++) {
    if (dist(samples[i]!, last) > radius * 2) return true;
  }
  return false;
}
