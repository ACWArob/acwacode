import { describe, expect, it } from "vite-plus/test";

import { isHoldGesture, recognizeShape, shapeToPoints, type Point } from "./noteShapes.logic";

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jitter(points: ReadonlyArray<Point>, amount: number, seed: number): Point[] {
  const next = rng(seed);
  return points.map((p) => ({
    x: p.x + (next() - 0.5) * 2 * amount,
    y: p.y + (next() - 0.5) * 2 * amount,
  }));
}

function walk(vertices: ReadonlyArray<Point>, spacing: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i]!;
    const b = vertices[i + 1]!;
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
    for (let s = 0; s < steps; s++) {
      out.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
    }
  }
  out.push(vertices[vertices.length - 1]!);
  return out;
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number, sweep: number, start = 0) {
  const count = 80;
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + (sweep * i) / count;
    return { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) };
  });
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

describe("recognizeShape", () => {
  it("recognizes a noisy slanted line", () => {
    const stroke = jitter(
      walk(
        [
          { x: 10, y: 10 },
          { x: 210, y: 130 },
        ],
        3,
      ),
      1.5,
      1,
    );
    const shape = recognizeShape(stroke);
    expect(shape?.kind).toBe("line");
    if (shape?.kind !== "line") return;
    expect(near(shape.from.x, 10, 4)).toBe(true);
    expect(near(shape.to.y, 130, 4)).toBe(true);
  });

  it("snaps near-horizontal and near-vertical lines to exact axes", () => {
    const horizontal = recognizeShape(
      walk(
        [
          { x: 0, y: 100 },
          { x: 200, y: 106 },
        ],
        4,
      ),
    );
    expect(horizontal?.kind).toBe("line");
    if (horizontal?.kind === "line") expect(horizontal.from.y).toBe(horizontal.to.y);

    const vertical = recognizeShape(
      walk(
        [
          { x: 50, y: 0 },
          { x: 56, y: 200 },
        ],
        4,
      ),
    );
    expect(vertical?.kind).toBe("line");
    if (vertical?.kind === "line") expect(vertical.from.x).toBe(vertical.to.x);

    const slanted = recognizeShape(
      walk(
        [
          { x: 0, y: 0 },
          { x: 200, y: 40 },
        ],
        4,
      ),
    );
    if (slanted?.kind === "line") expect(slanted.from.y).not.toBe(slanted.to.y);
  });

  it("recognizes a noisy rectangle as an axis-aligned box", () => {
    const corners = [
      { x: 40, y: 30 },
      { x: 240, y: 30 },
      { x: 240, y: 150 },
      { x: 40, y: 150 },
      { x: 40, y: 30 },
    ];
    const shape = recognizeShape(jitter(walk(corners, 4), 2, 2));
    expect(shape?.kind).toBe("rectangle");
    if (shape?.kind !== "rectangle") return;
    expect(near(shape.x, 40, 5)).toBe(true);
    expect(near(shape.y, 30, 5)).toBe(true);
    expect(near(shape.width, 200, 8)).toBe(true);
    expect(near(shape.height, 120, 8)).toBe(true);
  });

  it("recognizes a rectangle that starts mid-edge", () => {
    const corners = [
      { x: 140, y: 30 },
      { x: 240, y: 30 },
      { x: 240, y: 150 },
      { x: 40, y: 150 },
      { x: 40, y: 30 },
      { x: 140, y: 30 },
    ];
    expect(recognizeShape(jitter(walk(corners, 4), 2, 3))?.kind).toBe("rectangle");
  });

  it("recognizes a noisy circle and a squashed ellipse", () => {
    const circle = recognizeShape(jitter(ellipsePath(100, 100, 60, 60, Math.PI * 2.05), 2, 4));
    expect(circle?.kind).toBe("ellipse");
    if (circle?.kind === "ellipse") {
      expect(near(circle.cx, 100, 4)).toBe(true);
      expect(near(circle.rx, 60, 5)).toBe(true);
      expect(near(circle.ry, 60, 5)).toBe(true);
    }

    const oval = recognizeShape(jitter(ellipsePath(200, 80, 110, 50, Math.PI * 2, 1), 2, 5));
    expect(oval?.kind).toBe("ellipse");
    if (oval?.kind === "ellipse") {
      expect(oval.rx).toBeGreaterThan(oval.ry * 1.8);
    }
  });

  it("recognizes a noisy triangle", () => {
    const vertices = [
      { x: 100, y: 20 },
      { x: 200, y: 180 },
      { x: 20, y: 170 },
      { x: 100, y: 20 },
    ];
    const shape = recognizeShape(jitter(walk(vertices, 4), 2, 6));
    expect(shape?.kind).toBe("triangle");
    if (shape?.kind !== "triangle") return;
    const found = [shape.a, shape.b, shape.c];
    for (const expected of vertices.slice(0, 3)) {
      expect(found.some((p) => Math.hypot(p.x - expected.x, p.y - expected.y) < 14)).toBe(true);
    }
  });

  it("recognizes an arrow whose head is drawn back from the tip", () => {
    const tip = { x: 220, y: 100 };
    const stroke = walk([{ x: 20, y: 100 }, tip, { x: 190, y: 80 }, tip, { x: 190, y: 120 }], 3);
    const shape = recognizeShape(jitter(stroke, 1, 7));
    expect(shape?.kind).toBe("arrow");
    if (shape?.kind !== "arrow") return;
    expect(near(shape.to.x, 220, 6)).toBe(true);
    expect(near(shape.from.x, 20, 6)).toBe(true);
    expect(shape.from.y).toBe(shape.to.y);
  });

  it("returns null for handwriting-like and degenerate strokes", () => {
    const sine = Array.from({ length: 120 }, (_, i) => ({
      x: i * 3,
      y: 40 * Math.sin(i / 6),
    }));
    expect(recognizeShape(sine)).toBeNull();

    const zigzag = walk(
      [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
        { x: 40, y: 0 },
        { x: 60, y: 40 },
        { x: 80, y: 0 },
        { x: 100, y: 40 },
        { x: 120, y: 0 },
      ],
      3,
    );
    expect(recognizeShape(jitter(zigzag, 1, 8))).toBeNull();

    const cShape = ellipsePath(100, 100, 60, 60, Math.PI * 1.4, Math.PI * 0.2);
    expect(recognizeShape(jitter(cShape, 1.5, 9))).toBeNull();

    const sShape = Array.from({ length: 80 }, (_, i) => {
      const t = i / 79;
      const upper = t < 0.5;
      const angle = upper ? Math.PI * 0.1 + t * 2 * Math.PI * 1.4 : 0;
      return upper
        ? { x: 50 + 30 * Math.cos(angle), y: 30 - 30 * Math.sin(angle) }
        : {
            x: 50 - 30 * Math.cos(Math.PI * 0.1 + (t - 0.5) * 2 * Math.PI * 1.4),
            y: 90 + 30 * Math.sin(Math.PI * 0.1 + (t - 0.5) * 2 * Math.PI * 1.4),
          };
    });
    expect(recognizeShape(sShape)).toBeNull();

    expect(
      recognizeShape(
        walk(
          [
            { x: 0, y: 0 },
            { x: 10, y: 5 },
          ],
          1,
        ),
      ),
    ).toBeNull();
    expect(
      recognizeShape([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 0 },
      ]),
    ).toBeNull();
  });
});

describe("shapeToPoints", () => {
  it("closes closed shapes and leaves open ones open", () => {
    const closed = [
      { kind: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { kind: "ellipse", cx: 50, cy: 50, rx: 40, ry: 20 },
      { kind: "triangle", a: { x: 0, y: 0 }, b: { x: 80, y: 10 }, c: { x: 30, y: 70 } },
    ] as const;
    for (const shape of closed) {
      const points = shapeToPoints(shape);
      expect(points.length).toBeGreaterThan(8);
      expect(points[0]).toEqual(points[points.length - 1]);
    }

    const line = shapeToPoints({ kind: "line", from: { x: 0, y: 0 }, to: { x: 60, y: 0 } });
    expect(line[0]).toEqual({ x: 0, y: 0 });
    expect(line[line.length - 1]).toEqual({ x: 60, y: 0 });
    expect(line).toHaveLength(11);
  });

  it("respects spacing and draws an arrow head back from the tip", () => {
    const points = shapeToPoints({ kind: "arrow", from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }, 4);
    for (let i = 1; i < points.length; i++) {
      const gap = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
      expect(gap).toBeLessThanOrEqual(4.0001);
    }
    expect(points.some((p) => p.x < 100 && p.x > 70 && Math.abs(p.y) > 5)).toBe(true);
    expect(points.some((p) => p.y > 5)).toBe(true);
    expect(points.some((p) => p.y < -5)).toBe(true);
  });

  it("round-trips: a generated outline is recognized as the same kind", () => {
    const rect = shapeToPoints({ kind: "rectangle", x: 10, y: 10, width: 150, height: 90 });
    expect(recognizeShape(rect)?.kind).toBe("rectangle");
    const ellipse = shapeToPoints({ kind: "ellipse", cx: 80, cy: 60, rx: 70, ry: 40 });
    expect(recognizeShape(ellipse)?.kind).toBe("ellipse");
  });
});

describe("isHoldGesture", () => {
  const moving = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, y: 0, t: i * 20 }));
  const endX = 190;

  it("is true when the pen stops after moving", () => {
    const held = [
      ...moving,
      { x: endX + 1, y: 1, t: 500 },
      { x: endX, y: 0, t: 700 },
      { x: endX + 2, y: 1, t: 900 },
    ];
    expect(isHoldGesture(held)).toBe(true);
  });

  it("is false while the pen is still moving", () => {
    expect(isHoldGesture(moving)).toBe(false);
    const drifting = [...moving, { x: endX + 20, y: 0, t: 600 }, { x: endX + 40, y: 0, t: 900 }];
    expect(isHoldGesture(drifting)).toBe(false);
  });

  it("is false when the pause is too short or nothing moved before it", () => {
    const brief = [...moving, { x: endX, y: 0, t: 500 }, { x: endX + 1, y: 0, t: 600 }];
    expect(isHoldGesture(brief)).toBe(false);
    const stationary = [
      { x: 5, y: 5, t: 0 },
      { x: 6, y: 5, t: 300 },
      { x: 5, y: 6, t: 600 },
    ];
    expect(isHoldGesture(stationary)).toBe(false);
    expect(isHoldGesture([])).toBe(false);
  });

  it("honours custom hold time and radius", () => {
    const samples = [...moving, { x: endX + 8, y: 0, t: 500 }, { x: endX + 8, y: 0, t: 700 }];
    expect(isHoldGesture(samples, 250, 12)).toBe(true);
    expect(isHoldGesture(samples, 250, 3)).toBe(false);
  });
});
