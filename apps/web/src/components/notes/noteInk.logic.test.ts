import { describe, expect, it } from "vite-plus/test";

import {
  HIGHLIGHTER_INK,
  type InkPoint,
  isUniformInk,
  PEN_INK,
  simulatedPressure,
  streamlinePoints,
  strokeOutline,
} from "./noteInk.logic";

const line = (count: number, step: number, p: (index: number) => number = () => 0.5) =>
  Array.from({ length: count }, (_, index): InkPoint => ({ x: index * step, y: 0, p: p(index) }));

const pairs = (flat: ReadonlyArray<number>) =>
  Array.from({ length: flat.length / 2 }, (_, index) => [flat[2 * index]!, flat[2 * index + 1]!]);

/** The outline's vertical extent near x, which is the stroke's width along a horizontal line. */
const widthNear = (outline: ReadonlyArray<number>, x: number, reach = 3) => {
  const ys = pairs(outline)
    .filter(([px]) => Math.abs(px! - x) <= reach)
    .map(([, py]) => py!);
  return Math.max(...ys) - Math.min(...ys);
};

describe("streamlinePoints", () => {
  it("smooths jitter but keeps both endpoints", () => {
    const jittery = line(40, 5).map((point, index) => ({ ...point, y: index % 2 === 0 ? 3 : -3 }));
    const smooth = streamlinePoints(jittery, PEN_INK.streamline);
    expect(smooth[0]).toEqual(jittery[0]);
    expect(smooth.at(-1)!.x).toBe(jittery.at(-1)!.x);
    expect(smooth.at(-1)!.y).toBe(jittery.at(-1)!.y);
    const swing = (points: ReadonlyArray<InkPoint>) =>
      Math.max(...points.slice(5, -5).map((point) => Math.abs(point.y)));
    expect(swing(smooth)).toBeLessThan(swing(jittery) * 0.6);
  });
});

describe("strokeOutline", () => {
  const options = { size: 10, ...PEN_INK };

  it("closes a polygon around the stroke, wider where the pressure is higher", () => {
    const points = line(60, 4, (index) => (index < 30 ? 0.3 : 0.9));
    const outline = strokeOutline(points, options);
    expect(outline.length % 2).toBe(0);
    const [first] = pairs(outline);
    const [last] = pairs(outline).slice(-1);
    expect(Math.hypot(first![0]! - last![0]!, first![1]! - last![1]!)).toBeLessThan(10);
    expect(widthNear(outline, 180)).toBeGreaterThan(widthNear(outline, 60) * 1.4);
  });

  it("tapers the first and last points to narrower than the middle", () => {
    const outline = strokeOutline(line(60, 4), options);
    const middle = widthNear(outline, 120);
    expect(widthNear(outline, 2, 1.5)).toBeLessThan(middle * 0.6);
    expect(widthNear(outline, 234, 1.5)).toBeLessThan(middle * 0.6);
  });

  it("keeps a constant-pressure stroke uniform when it does not taper", () => {
    const outline = strokeOutline(line(60, 4), { size: 10, ...HIGHLIGHTER_INK });
    for (const x of [40, 100, 160, 200]) expect(widthNear(outline, x)).toBeCloseTo(10, 0);
    expect(isUniformInk(line(5, 4))).toBe(true);
    expect(isUniformInk(line(5, 4, (index) => 0.5 + index / 100))).toBe(false);
  });

  it("draws a tap as a dot", () => {
    const dot = pairs(strokeOutline([{ x: 50, y: 50, p: 0.5 }], options));
    expect(dot.length).toBeGreaterThanOrEqual(12);
    for (const [x, y] of dot) expect(Math.hypot(x! - 50, y! - 50)).toBeCloseTo(5);
  });
});

describe("simulatedPressure", () => {
  it("thins faster movement and eases between samples", () => {
    const start = { x: 0, y: 0, p: 0.55, t: 0 };
    const slow = simulatedPressure(start, { x: 1, y: 0, t: 10 });
    const fast = simulatedPressure(start, { x: 40, y: 0, t: 10 });
    expect(fast).toBeLessThan(slow);
    expect(slow).toBeLessThan(0.68);
    expect(fast).toBeGreaterThan(0.3);
  });
});
