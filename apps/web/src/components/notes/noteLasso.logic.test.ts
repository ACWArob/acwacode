import { describe, expect, it } from "vite-plus/test";

import {
  boundsOf,
  cropRect,
  duplicateStrokes,
  hitTestSelection,
  mergeBounds,
  pointInPolygon,
  rectsBounds,
  rectsInLasso,
  scaleStrokes,
  strokesInLasso,
  translateStrokes,
} from "./noteLasso.logic";

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

const cShape = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 3 },
  { x: 3, y: 3 },
  { x: 3, y: 7 },
  { x: 10, y: 7 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

const line = (...xs: number[]) => ({
  color: "red",
  points: xs.map((x) => ({ x, y: 5, p: 0.5 })),
});

describe("pointInPolygon", () => {
  it.each([
    ["inside square", { x: 5, y: 5 }, square, true],
    ["outside square", { x: 15, y: 5 }, square, false],
    ["inside concave arm", { x: 8, y: 1 }, cShape, true],
    ["inside concave notch", { x: 8, y: 5 }, cShape, false],
    ["inside concave spine", { x: 1, y: 5 }, cShape, true],
    ["empty polygon", { x: 0, y: 0 }, [], false],
  ])("%s", (_name, point, polygon, expected) => {
    expect(pointInPolygon(point, polygon)).toBe(expected);
  });
});

describe("strokesInLasso", () => {
  it.each([
    ["fully inside", line(1, 2, 3, 4), [0]],
    ["fully outside", line(20, 21, 22), []],
    ["60% inside meets threshold", line(1, 2, 3, 20, 21), [0]],
    ["40% inside misses threshold", line(1, 2, 20, 21, 22), []],
    ["no points", line(), []],
  ])("%s", (_name, stroke, expected) => {
    expect(strokesInLasso([stroke], square)).toEqual(expected);
  });

  it("honours a custom fraction and returns indices in order", () => {
    const strokes = [line(1, 2), line(20, 21), line(1, 20)];
    expect(strokesInLasso(strokes, square, 0.5)).toEqual([0, 2]);
    expect(strokesInLasso(strokes, square, 1)).toEqual([0]);
  });

  it("uses a concave lasso correctly", () => {
    const inNotch = {
      points: [
        { x: 8, y: 5 },
        { x: 9, y: 5 },
      ],
    };
    expect(strokesInLasso([inNotch], cShape)).toEqual([]);
  });

  it.each([
    [[]],
    [[{ x: 0, y: 0 }]],
    [
      [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
    ],
  ])("degenerate lasso %j selects nothing", (lasso) => {
    expect(strokesInLasso([line(1, 2, 3)], lasso)).toEqual([]);
  });
});

describe("boundsOf", () => {
  it("is null for no strokes or no points", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ points: [] }])).toBeNull();
  });

  it("spans all strokes", () => {
    expect(
      boundsOf([
        { points: [{ x: 1, y: 8 }] },
        {
          points: [
            { x: -2, y: 3 },
            { x: 5, y: 9 },
          ],
        },
      ]),
    ).toEqual({ minX: -2, minY: 3, maxX: 5, maxY: 9 });
  });
});

describe("transforms", () => {
  const original = [
    {
      color: "blue",
      points: [
        { x: 2, y: 4, p: 0.7 },
        { x: 4, y: 8, p: 0.3 },
      ],
    },
  ];
  const snapshot = structuredClone(original);

  it("translateStrokes moves points and preserves fields without mutating", () => {
    const moved = translateStrokes(original, 10, -1);
    expect(moved).toEqual([
      {
        color: "blue",
        points: [
          { x: 12, y: 3, p: 0.7 },
          { x: 14, y: 7, p: 0.3 },
        ],
      },
    ]);
    expect(original).toEqual(snapshot);
    expect(moved[0]).not.toBe(original[0]);
  });

  it("scaleStrokes scales about the origin and preserves fields", () => {
    const scaled = scaleStrokes(original, 2, { x: 2, y: 4 });
    expect(scaled).toEqual([
      {
        color: "blue",
        points: [
          { x: 2, y: 4, p: 0.7 },
          { x: 6, y: 12, p: 0.3 },
        ],
      },
    ]);
    expect(original).toEqual(snapshot);
  });

  it("duplicateStrokes returns offset copies leaving the originals", () => {
    const copies = duplicateStrokes(original, { x: 5, y: 5 });
    expect(copies[0]!.points[0]).toEqual({ x: 7, y: 9, p: 0.7 });
    expect(copies[0]!.color).toBe("blue");
    expect(original).toEqual(snapshot);
  });
});

describe("cropRect", () => {
  const bounds = { minX: 100, minY: 200, maxX: 300, maxY: 400 };

  it.each([
    ["pads inside the page", bounds, 20, 1200, 1600, { x: 80, y: 180, width: 240, height: 240 }],
    [
      "clamps to the top-left",
      { minX: 5, minY: 5, maxX: 50, maxY: 50 },
      20,
      1200,
      1600,
      { x: 0, y: 0, width: 70, height: 70 },
    ],
    [
      "clamps to the bottom-right",
      { minX: 1100, minY: 1500, maxX: 1190, maxY: 1590 },
      20,
      1200,
      1600,
      { x: 1080, y: 1480, width: 120, height: 120 },
    ],
    ["zero padding", bounds, 0, 1200, 1600, { x: 100, y: 200, width: 200, height: 200 }],
  ])("%s", (_name, b, padding, w, h, expected) => {
    expect(cropRect(b, padding, w, h)).toEqual(expected);
  });
});

describe("hitTestSelection", () => {
  const bounds = { minX: 10, minY: 10, maxX: 110, maxY: 60 };

  it.each([
    ["center", { x: 50, y: 30 }, "inside"],
    ["edge", { x: 10, y: 10 }, "inside"],
    ["on the se corner", { x: 110, y: 60 }, "handle-se"],
    ["near the se corner, outside bounds", { x: 116, y: 66 }, "handle-se"],
    ["near the se corner, inside bounds", { x: 104, y: 56 }, "handle-se"],
    ["outside", { x: 200, y: 200 }, null],
    ["just outside the handle", { x: 130, y: 80 }, null],
  ] as const)("%s", (_name, point, expected) => {
    expect(hitTestSelection(point, bounds, 12)).toBe(expected);
  });
});

describe("item boxes", () => {
  it("selects boxes whose centre is inside the lasso and merges bounds", () => {
    const rects = [
      { x: 2, y: 2, width: 4, height: 4 },
      { x: 8, y: 8, width: 10, height: 10 },
    ];
    expect(rectsInLasso(rects, square)).toEqual([0]);
    expect(rectsInLasso(rects, square.slice(0, 2))).toEqual([]);
    expect(rectsBounds(rects)).toEqual({ minX: 2, minY: 2, maxX: 18, maxY: 18 });
    expect(rectsBounds([])).toBeNull();
    const a = { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    expect(mergeBounds(a, null)).toBe(a);
    expect(mergeBounds(a, { minX: -1, minY: 2, maxX: 3, maxY: 4 })).toEqual({
      minX: -1,
      minY: 0,
      maxX: 3,
      maxY: 4,
    });
  });
});
