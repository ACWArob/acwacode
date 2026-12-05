/**
 * Ink outlines in the manner of perfect-freehand: the pen's path is low-passed, each point gets
 * a radius from its pressure, and the stroke becomes one filled polygon with tapered, rounded
 * ends. Strokes whose points all share one pressure (line tool, snapped shapes, agent pages) stay
 * uniform polylines, so straight rules and boxes keep their corners.
 */

export interface InkPoint {
  readonly x: number;
  readonly y: number;
  /** 0..1; 0.5 is the neutral width. */
  readonly p: number;
}

export interface InkOptions {
  /** Stroke width at neutral pressure, page units. */
  readonly size: number;
  /** How much pressure changes the width: 0 is uniform. */
  readonly thinning: number;
  /** Drops points closer than this share of `size`, so tiny jitter does not wrinkle the edge. */
  readonly smoothing: number;
  /** Low-pass strength, 0..1: higher follows the pen more loosely. */
  readonly streamline: number;
  /** Whether the ends narrow to a point. */
  readonly taper: boolean;
}

export const PEN_INK = { thinning: 0.6, smoothing: 0.5, streamline: 0.45, taper: true } as const;
export const HIGHLIGHTER_INK = {
  thinning: 0,
  smoothing: 0.5,
  streamline: 0.45,
  taper: false,
} as const;

/** Taper length as a multiple of the size, capped at this share of the stroke's length. */
const TAPER_SIZES = 2.5;
const TAPER_SHARE = 0.35;
const TAPER_MIN = 0.2;
const CAP_STEPS = 8;

/** True when every point has the same pressure: such strokes render as plain uniform lines. */
export function isUniformInk(points: ReadonlyArray<InkPoint>): boolean {
  const first = points[0]?.p;
  return points.every((point) => point.p === first);
}

/**
 * Low-passes the path: each point moves only part way towards the next raw sample, which irons
 * out jitter and stair-steps. The first and last raw points are kept so the ink reaches the pen.
 */
export function streamlinePoints(
  points: ReadonlyArray<InkPoint>,
  streamline: number,
  minDistance = 0,
): InkPoint[] {
  if (points.length < 3) return [...points];
  const follow = 1 - Math.max(0, Math.min(0.95, streamline));
  const out: InkPoint[] = [points[0]!];
  let previous = points[0]!;
  for (let index = 1; index < points.length - 1; index++) {
    const raw = points[index]!;
    const next = {
      x: previous.x + (raw.x - previous.x) * follow,
      y: previous.y + (raw.y - previous.y) * follow,
      p: previous.p + (raw.p - previous.p) * 0.5,
    };
    if (Math.hypot(next.x - previous.x, next.y - previous.y) < minDistance) continue;
    out.push(next);
    previous = next;
  }
  const last = points.at(-1)!;
  out.push({ ...last, p: previous.p + (last.p - previous.p) * 0.5 });
  return out;
}

/** perfect-freehand's radius: neutral pressure keeps half the size whatever the thinning. */
const inkRadius = (size: number, thinning: number, pressure: number): number =>
  Math.max(0.05 * size, size * (0.5 - thinning * (0.5 - pressure)));

/**
 * The stroke's outline as a closed polygon (flat x,y pairs): the left edge forwards, a round cap,
 * the right edge back, a round cap. A stroke that never leaves its first point is a circle.
 */
export function strokeOutline(points: ReadonlyArray<InkPoint>, options: InkOptions): number[] {
  if (points.length === 0) return [];
  const path = streamlinePoints(
    points,
    options.streamline,
    options.size * options.smoothing * 0.25,
  );
  const lengths = [0];
  for (let index = 1; index < path.length; index++) {
    const a = path[index - 1]!;
    const b = path[index]!;
    lengths.push(lengths[index - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = lengths.at(-1)!;
  const first = path[0]!;
  if (total < options.size * 0.1) {
    return circle(first.x, first.y, inkRadius(options.size, options.thinning, first.p), 16);
  }
  const taper = options.taper ? Math.min(options.size * TAPER_SIZES, total * TAPER_SHARE) : 0;
  const ease = (t: number) => TAPER_MIN + (1 - TAPER_MIN) * t * (2 - t);
  const radii = path.map((point, index) => {
    let radius = inkRadius(options.size, options.thinning, point.p);
    if (taper > 0) {
      radius *= ease(Math.min(1, lengths[index]! / taper));
      radius *= ease(Math.min(1, (total - lengths[index]!) / taper));
    }
    return radius;
  });
  const left: number[] = [];
  const right: number[] = [];
  let nx = 0;
  let ny = 0;
  path.forEach((point, index) => {
    const before = path[Math.max(0, index - 1)]!;
    const after = path[Math.min(path.length - 1, index + 1)]!;
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const length = Math.hypot(dx, dy);
    // Repeated points keep the previous direction.
    if (length > 1e-6) {
      nx = -dy / length;
      ny = dx / length;
    }
    const radius = radii[index]!;
    left.push(point.x + nx * radius, point.y + ny * radius);
    right.push(point.x - nx * radius, point.y - ny * radius);
  });
  const last = path.at(-1)!;
  const outline = [...left];
  outline.push(...arc(last.x, last.y, radii.at(-1)!, Math.atan2(ny, nx), -1));
  for (let index = right.length - 2; index >= 0; index -= 2) {
    outline.push(right[index]!, right[index + 1]!);
  }
  const start = path[1] ?? first;
  const sx = start.x - first.x;
  const sy = start.y - first.y;
  const startLength = Math.hypot(sx, sy) || 1;
  outline.push(
    ...arc(first.x, first.y, radii[0]!, Math.atan2(-sx / startLength, sy / startLength), -1),
  );
  return outline;
}

/** A half circle from `angle`, sweeping π in `direction`, without its end points. */
function arc(cx: number, cy: number, radius: number, angle: number, direction: 1 | -1): number[] {
  const out: number[] = [];
  for (let step = 1; step < CAP_STEPS; step++) {
    const theta = angle + direction * Math.PI * (step / CAP_STEPS);
    out.push(cx + radius * Math.cos(theta), cy + radius * Math.sin(theta));
  }
  return out;
}

function circle(cx: number, cy: number, radius: number, steps: number): number[] {
  const out: number[] = [];
  for (let step = 0; step < steps; step++) {
    const theta = (step / steps) * 2 * Math.PI;
    out.push(cx + radius * Math.cos(theta), cy + radius * Math.sin(theta));
  }
  return out;
}

/** Page units per millisecond at which simulated pressure bottoms out. */
const FAST_SPEED = 2.5;
const SIM_HIGH = 0.68;
const SIM_LOW = 0.3;
const SIM_EASE = 0.3;

/**
 * Pressure for input that has none (mouse, finger): faster movement draws thinner, eased from
 * the previous point's pressure so the width swells and thins smoothly.
 */
export function simulatedPressure(
  previous: { readonly x: number; readonly y: number; readonly p: number; readonly t: number },
  next: { readonly x: number; readonly y: number; readonly t: number },
): number {
  const dt = Math.max(1, next.t - previous.t);
  const speed = Math.hypot(next.x - previous.x, next.y - previous.y) / dt;
  const target = SIM_HIGH - (SIM_HIGH - SIM_LOW) * Math.min(1, speed / FAST_SPEED);
  return Math.round((previous.p + (target - previous.p) * SIM_EASE) * 100) / 100;
}

/** The pressure a stroke starts with when it is simulated. */
export const SIMULATED_START_PRESSURE = 0.55;
