import { describe, expect, it } from "vite-plus/test";

import { pasteClip } from "./noteClipboard.logic";
import type { NoteStroke, NoteTextItem } from "./NoteSheet.logic";
import { loopArea } from "./noteLasso.logic";

const stroke: NoteStroke = {
  tool: "pen",
  color: "#111827",
  width: 4,
  points: [
    { x: 10, y: 10, p: 0.5 },
    { x: 20, y: 20, p: 0.5 },
  ],
};
const box: NoteTextItem = {
  kind: "text",
  id: "a",
  x: 100,
  y: 100,
  width: 200,
  text: "hi",
  size: 28,
  color: "#111827",
  author: "agent",
};
const clip = { strokes: [stroke], items: [box], picture: null };

describe("pasting a copied selection", () => {
  it("keeps its place on another page and steps aside on the same one", () => {
    const first = pasteClip({ strokes: [], items: [] }, clip, () => "b")!;
    expect(first).toMatchObject({ indexes: [0], itemIds: ["b"] });
    expect(first.content.strokes[0]!.points[0]).toMatchObject({ x: 10, y: 10 });
    expect(first.content.items[0]).toMatchObject({ id: "b", x: 100, author: "me" });
    const again = pasteClip(first.content, clip, () => "c")!;
    expect(again).toMatchObject({ indexes: [1], itemIds: ["c"] });
    expect(again.content.items[1]).toMatchObject({ x: 132, y: 132 });
  });

  it("treats a loop around nothing as an area worth asking about, but not a flick", () => {
    expect(
      loopArea([
        { x: 0, y: 0 },
        { x: 200, y: 10 },
        { x: 90, y: 120 },
      ]),
    ).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 120 });
    expect(
      loopArea([
        { x: 0, y: 0 },
        { x: 200, y: 4 },
      ]),
    ).toBeNull();
  });
});
