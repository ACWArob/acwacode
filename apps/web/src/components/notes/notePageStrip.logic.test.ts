import { describe, expect, it } from "vite-plus/test";

import {
  editPage,
  editItems,
  movePage,
  type NoteSheet,
  type NoteStroke,
  pageOf,
  setDarkPaper,
  updateCurrentPage,
} from "./NoteSheet.logic";
import {
  dragStep,
  clampDrag,
  dropIndex,
  edgeScroll,
  movedIndex,
  sameStripEntries,
  scrollToReveal,
  stripEntries,
  ThumbnailCache,
  undoPageMove,
} from "./notePageStrip.logic";

const stroke = (x: number): NoteStroke => ({
  tool: "pen",
  color: "#111827",
  width: 4,
  points: [{ x, y: 10, p: 0.5 }],
});

const sheetOf = (...xs: number[]): NoteSheet => ({
  pages: xs.map((x) => pageOf([stroke(x)])),
  current: 0,
  paper: "lined",
});

describe("thumbnail cache", () => {
  it("evicts the least recently used entry and disposes it", () => {
    const disposed: string[] = [];
    const cache = new ThumbnailCache<string>(2, (value) => disposed.push(value));
    cache.set("a", "A");
    cache.set("b", "B");
    expect(cache.get("a")).toBe("A");
    cache.set("c", "C");
    expect(disposed).toEqual(["B"]);
    expect(cache.has("b")).toBe(false);
    expect([cache.has("a"), cache.has("c"), cache.size]).toEqual([true, true, 2]);
  });

  it("disposes a replaced value but not one set again", () => {
    const disposed: string[] = [];
    const cache = new ThumbnailCache<string>(4, (value) => disposed.push(value));
    cache.set("a", "A1");
    cache.set("a", "A1");
    expect(disposed).toEqual([]);
    cache.set("a", "A2");
    expect(disposed).toEqual(["A1"]);
    expect(cache.get("a")).toBe("A2");
    expect(cache.get("missing")).toBeUndefined();
  });
});

describe("strip entries", () => {
  it("changes only the edited page's key", () => {
    const sheet = sheetOf(1, 2, 3);
    const before = stripEntries(sheet);
    const edited = updateCurrentPage(sheet, (page) => editPage(page, [stroke(9)]));
    const after = stripEntries(edited);
    expect(after.map((entry, index) => entry.key === before[index]!.key)).toEqual([
      false,
      true,
      true,
    ]);
    expect(sameStripEntries(before, stripEntries(sheet))).toBe(true);
    expect(sameStripEntries(before, after)).toBe(false);
  });

  it("keys by content, not position, so a reorder keeps every key", () => {
    const sheet = sheetOf(1, 2);
    const swapped = { ...sheet, pages: [sheet.pages[1]!, sheet.pages[0]!] };
    const [a, b] = stripEntries(sheet);
    expect(stripEntries(swapped).map((entry) => entry.key)).toEqual([b!.key, a!.key]);
  });

  it.each<[name: string, change: (sheet: NoteSheet) => NoteSheet]>([
    ["paper style", (sheet) => ({ ...sheet, paper: "grid" })],
    ["dark paper", (sheet) => setDarkPaper(sheet, true)],
    [
      "items",
      (sheet) =>
        updateCurrentPage(sheet, (page) =>
          editItems(page, [
            {
              kind: "text",
              id: "t",
              x: 0,
              y: 0,
              width: 200,
              text: "hi",
              size: 40,
              color: "#111827",
              author: "me",
            },
          ]),
        ),
    ],
  ])("changes the key with the %s", (_, change) => {
    const sheet = sheetOf(1);
    expect(stripEntries(change(sheet))[0]!.key).not.toBe(stripEntries(sheet)[0]!.key);
  });

  it("carries titles, the agent marker and per-page dark paper", () => {
    const sheet = setDarkPaper(
      {
        ...sheetOf(1),
        pages: [
          pageOf([{ ...stroke(1), color: "#7c3aed" }], { title: "Lecture" }),
          pageOf([], { background: { kind: "pdf", path: "notes/a.pdf", page: 1 } }),
        ],
      },
      true,
    );
    expect(stripEntries(sheet).map(({ title, agent, dark }) => ({ title, agent, dark }))).toEqual([
      { title: "Lecture", agent: true, dark: true },
      { title: "", agent: false, dark: false },
    ]);
  });
});

it.each<[name: string, tileLeft: number, expected: number | null]>([
  ["leaves a visible tile alone", 100, null],
  ["scrolls left to a tile before the view", 20, 12],
  ["scrolls right to a tile past the view", 300, 128],
  ["never scrolls before the start", 4, 0],
])("%s", (_, tileLeft, expected) => {
  expect(scrollToReveal({ left: 50, width: 240 }, { left: tileLeft, width: 60 }, 8)).toBe(expected);
});

describe("dragging a page", () => {
  // Tiles of differing widths, 4px apart, as titles make them.
  const tiles = [
    { left: 8, width: 68 },
    { left: 80, width: 72 },
    { left: 156, width: 68 },
    { left: 228, width: 68 },
  ];

  it.each([
    ["stays put before it passes a neighbour's middle", 1, 150, 1],
    ["moves right past a neighbour's middle", 1, 191, 2],
    ["moves left past a neighbour's middle", 2, 100, 1],
    ["clamps to the first slot", 3, -500, 0],
    ["clamps to the last slot", 0, 900, 3],
  ])("%s", (_name, from, center, expected) => {
    expect(dropIndex(tiles, from, center)).toBe(expected);
  });

  // Past the ends the lifted tile would widen the strip, which would then scroll without end.
  it.each([
    [40, 40],
    [-500, -72],
    [5000, 144],
  ])("keeps the lifted tile among the pages (%i)", (dx, expected) => {
    expect(clampDrag(tiles, 1, dx)).toBe(expected);
  });

  it("makes room by the dragged tile's width and gap", () => {
    expect(dragStep(tiles, 1)).toBe(76);
    expect(dragStep(tiles.slice(0, 1), 0)).toBe(68);
  });

  it.each([
    [0, 2],
    [3, 1],
    [2, 2],
  ])("shifts every page to where moving %i to %i puts it", (from, to) => {
    const sheet: NoteSheet = {
      pages: ["a", "b", "c", "d"].map((title) => pageOf([], { title })),
      current: 0,
      paper: "lined",
    };
    const moved = movePage(sheet, from, to);
    sheet.pages.forEach((page, index) => {
      expect(movedIndex(index, from, to)).toBe(moved.pages.indexOf(page));
    });
  });

  it.each([
    ["near the left edge", 110, -1],
    ["near the right edge", 390, 1],
    ["in the middle", 250, 0],
  ])("scrolls the strip %s", (_name, x, direction) => {
    expect(Math.sign(edgeScroll(x, { left: 100, right: 400 }))).toBe(direction);
  });
});

describe("undoing a page move", () => {
  const before: NoteSheet = {
    pages: ["a", "b", "c"].map((title) => pageOf([], { title })),
    current: 0,
    paper: "lined",
  };
  const after = movePage(before, 2, 0);
  const titles = (sheet: NoteSheet | null) => sheet?.pages.map((page) => page.title).join("");
  const edit = (sheet: NoteSheet, index: number) =>
    updateCurrentPage({ ...sheet, current: index }, (page) => editPage(page, [stroke(1)]));

  it.each([
    ["puts the page back", after, "abc"],
    ["keeps ink added to the moved page", edit(after, 0), "abc"],
    ["keeps ink added to another page", edit(after, 2), "abc"],
  ])("%s", (_name, sheet, expected) => {
    const undone = undoPageMove(sheet, after, 2, 0);
    expect(titles(undone)).toBe(expected);
    expect(undone!.pages.flatMap((page) => page.strokes)).toHaveLength(
      sheet.pages.flatMap((page) => page.strokes).length,
    );
  });

  it.each([
    ["a page was added", { ...after, pages: [...after.pages, pageOf()] }],
    ["it cannot tell which page moved", edit(edit(after, 0), 1)],
  ])("gives up once %s", (_name, sheet) => {
    expect(undoPageMove(sheet, after, 2, 0)).toBeNull();
  });
});
