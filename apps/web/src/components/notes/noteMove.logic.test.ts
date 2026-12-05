import { describe, expect, it } from "vite-plus/test";

import { clampMove, movePress, pickAt, strokeGroup } from "./noteMove.logic";
import type { NoteStroke } from "./NoteSheet.logic";

const stroke = (x1: number, y1: number, x2: number, y2: number): NoteStroke => ({
  tool: "pen",
  color: "#111827",
  width: 4,
  points: [
    { x: x1, y: y1, p: 0.5 },
    { x: x2, y: y2, p: 0.5 },
  ],
});

// A word (stem, dot, next letter), a second word further right, and a word on the next rule.
const strokes = [
  stroke(100, 110, 100, 130),
  stroke(100, 101, 101, 101),
  stroke(112, 110, 130, 130),
  stroke(200, 110, 230, 130),
  stroke(100, 158, 130, 178),
];

describe("strokeGroup", () => {
  it.each([
    ["a letter takes its dot and neighbours", 0, [0, 1, 2]],
    ["a word further along stays apart", 3, [3]],
    ["the next ruled line stays apart", 4, [4]],
  ])("%s", (_name, seed, expected) => {
    expect(strokeGroup(strokes, seed)).toEqual(expected);
  });
});

describe("pickAt", () => {
  const texts = [{ id: "block", x: 90, y: 300, width: 400, height: 80 }];
  const images = [{ id: "photo", x: 0, y: 0, width: 600, height: 600 }];

  it.each([
    ["typed or agent text", 200, 320, { indexes: [], itemIds: ["block"] }],
    ["ink over an image, as its group", 121, 119, { indexes: [0, 1, 2], itemIds: [] }],
    ["near ink within the reach", 238, 130, { indexes: [3], itemIds: [] }],
    ["an image where there is no ink", 500, 500, { indexes: [], itemIds: ["photo"] }],
    ["nothing on bare paper", 900, 900, null],
  ])("picks %s", (_name, x, y, expected) => {
    expect(pickAt(strokes, texts, images, { x, y }, 10)).toEqual(expected);
  });
});

describe("movePress", () => {
  const current = {
    indexes: [0, 1],
    itemIds: [],
    bounds: { minX: 0, minY: 0, maxX: 200, maxY: 100 },
  };
  const inside = { indexes: [0], itemIds: [] };
  const other = { indexes: [], itemIds: ["block"] };

  it.each([
    ["the corner handle resizes", { x: 205, y: 104 }, null, "resize"],
    ["a selected item drags the selection", { x: 50, y: 50 }, inside, "keep"],
    ["blank space in the selection drags it", { x: 50, y: 50 }, null, "keep"],
    ["another item on top takes over", { x: 50, y: 50 }, other, "pick"],
    ["an item elsewhere takes over", { x: 600, y: 600 }, other, "pick"],
    ["bare paper elsewhere selects nothing", { x: 600, y: 600 }, null, "empty"],
  ])("%s", (_name, point, pick, expected) => {
    expect(movePress(current, pick, point, 30)).toBe(expected);
  });

  it("moves a tiny selection from its middle and resizes it from its corner", () => {
    const tiny = { indexes: [0], itemIds: [], bounds: { minX: 0, minY: 0, maxX: 24, maxY: 24 } };
    expect(movePress(tiny, inside, { x: 12, y: 12 }, 30)).toBe("keep");
    expect(movePress(tiny, null, { x: 28, y: 28 }, 30)).toBe("resize");
  });
});

describe("clampMove", () => {
  it.each([
    ["leaves a move on the page alone", 100, 200, 300, 400, [300, 400]],
    ["stops with the middle at the top left", 100, 200, -900, -900, [-150, -225]],
    ["stops with the middle at the bottom right", 100, 200, 5000, 5000, [1050, 1375]],
    ["never yanks back what is already off the page", -400, 200, 0, 10, [0, 10]],
  ])("%s", (_name, x, y, dx, dy, [expectedX, expectedY]) => {
    const bounds = { minX: x, minY: y, maxX: x + 100, maxY: y + 50 };
    expect(clampMove(bounds, dx, dy)).toEqual({ dx: expectedX, dy: expectedY });
  });
});
