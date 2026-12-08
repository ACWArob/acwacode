import { noteInkHash } from "@t3tools/shared/noteInk";
import { describe, expect, it } from "vite-plus/test";

import {
  addItems,
  addPage,
  addPdfPages,
  adoptUnderTextBox,
  appendPage,
  buildJpegPdf,
  clearPage,
  currentPage,
  deletePage,
  erasedInkHashes,
  duplicatePage,
  contentVerticalRange,
  editItems,
  editPage,
  emptySheet,
  eraseAt,
  goToPage,
  inkVerticalRange,
  isStudyModeLaunchPhrase,
  itemAt,
  MAX_PAGE_ITEMS,
  MAX_STORED_CHARS,
  movePage,
  type NoteImageItem,
  type NoteSheet,
  type NoteStroke,
  type NoteTextItem,
  noteSheetPdfName,
  openBlankPage,
  PAGE_HEIGHT,
  pageExtrasFingerprint,
  pageHasAgentContent,
  pageOf,
  pageShowsDark,
  pagesToAttach,
  PAPER_STYLES,
  paperGeometry,
  type PaperStyle,
  parseSheet,
  pointerDownAction,
  pointerDraws,
  redoPage,
  scaleItems,
  serializeSheet,
  setDarkPaper,
  sheetView,
  snapShape,
  snapToPaper,
  translateItems,
  undoPage,
  updateCurrentPage,
  upsertTextItem,
  textItemHeight,
} from "./NoteSheet.logic";

const stroke = (points: Array<[number, number]>, width = 4): NoteStroke => ({
  tool: "pen",
  color: "#111827",
  width,
  points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
});

const text = (id: string, overrides: Partial<NoteTextItem> = {}): NoteTextItem => ({
  kind: "text",
  id,
  x: 100,
  y: 200,
  width: 400,
  text: "hello",
  size: 40,
  color: "#2563eb",
  author: "me",
  ...overrides,
});

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
const image = (id: string): NoteImageItem => ({
  kind: "image",
  id,
  x: 10,
  y: 20,
  width: 300,
  height: 150,
  src: PIXEL,
});

const sheetOf = (...pages: NoteStroke[][]): NoteSheet => ({
  pages: pages.map((strokes) => pageOf(strokes)),
  current: 0,
  paper: "lined",
});

describe("page history", () => {
  it("undoes and redoes per page, and a new edit drops the redo stack", () => {
    const a = stroke([[0, 0]]);
    const b = stroke([[10, 10]]);
    let page = editPage(editPage(pageOf(), [a]), [a, b]);
    page = undoPage(page);
    expect(page.strokes).toEqual([a]);
    page = redoPage(page);
    expect(page.strokes).toEqual([a, b]);
    page = editPage(undoPage(page), []);
    expect(redoPage(page)).toBe(page);
    expect(undoPage(undoPage(undoPage(page))).strokes).toEqual([]);
  });

  it("undoes item and stroke edits as one history, keeping the background and title", () => {
    const ink = stroke([[1, 1]]);
    const base = pageOf([], {
      background: { kind: "pdf", path: "notes/a.pdf", page: 2 },
      title: "a p.2",
    });
    let page = editPage(editItems(base, [text("t1")]), [ink]);
    expect(page.past).toHaveLength(2);
    page = undoPage(page);
    expect(page.strokes).toEqual([]);
    expect(page.items.map((item) => item.id)).toEqual(["t1"]);
    page = undoPage(page);
    expect(page.items).toEqual([]);
    expect(page.background).toEqual(base.background);
    expect(page.title).toBe("a p.2");
    page = redoPage(redoPage(page));
    expect(page.strokes).toEqual([ink]);
    expect(page.items).toHaveLength(1);
    expect(editItems(page, page.items)).toBe(page);
  });

  it("keeps another page's history when one page is edited", () => {
    let sheet = addPage(
      updateCurrentPage(emptySheet(), (page) => editPage(page, [stroke([[1, 1]])])),
    );
    sheet = updateCurrentPage(sheet, (page) => editPage(page, [stroke([[2, 2]])]));
    sheet = goToPage(sheet, 0);
    expect(currentPage(sheet).past).toHaveLength(1);
    sheet = updateCurrentPage(sheet, undoPage);
    expect(currentPage(sheet).strokes).toEqual([]);
    expect(sheet.pages[1]!.strokes).toHaveLength(1);
  });
});

describe("page list", () => {
  it("opens a blank page for a new note, reusing one left at the end", () => {
    const used = sheetOf([stroke([[1, 1]])]);
    const opened = openBlankPage(used);
    expect([opened.pages.length, opened.current]).toEqual([2, 1]);
    const again = openBlankPage(goToPage(opened, 0));
    expect([again.pages.length, again.current]).toEqual([2, 1]);
  });

  it("adds and duplicates after the current page and moves to it", () => {
    const ink = stroke([[5, 5]]);
    const sheet = duplicatePage(addPage(sheetOf([ink], [])));
    expect(sheet.pages.map((page) => page.strokes.length)).toEqual([1, 0, 0, 0]);
    expect(sheet.current).toBe(2);
    const fromFirst = duplicatePage(sheetOf([ink], []));
    expect(fromFirst.current).toBe(1);
    expect(fromFirst.pages[1]!.strokes).toEqual([ink]);
  });

  it("clears the last page instead of deleting it, undoably", () => {
    const sheet = deletePage(sheetOf([stroke([[5, 5]])]));
    expect(sheet.pages).toHaveLength(1);
    expect(currentPage(sheet).strokes).toEqual([]);
    expect(currentPage(updateCurrentPage(sheet, undoPage)).strokes).toHaveLength(1);
    expect(clearPage(sheet)).toBe(sheet);
  });

  it.each<[name: string, current: number, from: number, to: number, order: string, after: number]>([
    ["moves the current page right", 0, 0, 1, "bac", 1],
    ["moves the current page left", 2, 2, 1, "acb", 1],
    ["keeps the current page when another moves past it", 1, 0, 2, "bca", 0],
    ["moves a page to the front", 0, 2, 0, "cab", 1],
    ["ignores a move off the end", 2, 2, 3, "abc", 2],
    ["ignores a move off the start", 0, 0, -1, "abc", 0],
    ["ignores a move onto itself", 1, 1, 1, "abc", 1],
  ])("%s", (_, current, from, to, order, after) => {
    const sheet = { ...sheetOf([], [], []), current };
    const named = {
      ...sheet,
      pages: sheet.pages.map((page, index) => ({ ...page, title: "abc"[index]! })),
    };
    const moved = movePage(named, from, to);
    expect(moved.pages.map((page) => page.title).join("")).toBe(order);
    expect(moved.current).toBe(after);
    if (order === "abc") expect(moved).toBe(named);
  });

  it("appends a page at the end and moves to it", () => {
    const sheet = appendPage(sheetOf([stroke([[1, 1]])], [stroke([[2, 2]])]));
    expect(sheet.pages).toHaveLength(3);
    expect(sheet.current).toBe(2);
    expect(sheet.pages[2]!.strokes).toEqual([]);
    expect(sheetView(sheet).canAddPage).toBe(true);
  });

  it("deletes a middle page and keeps the index in range", () => {
    const last = goToPage(sheetOf([], [stroke([[1, 1]])], []), 2);
    expect(deletePage(last).current).toBe(1);
    expect(goToPage(last, 99).current).toBe(2);
  });
});

it("erases whole strokes the eraser touches", () => {
  const near = stroke([
    [0, 0],
    [100, 0],
  ]);
  const far = stroke([[500, 500]]);
  const strokes = [near, far];
  expect(eraseAt(strokes, 50, 10, 8)).toEqual([far]);
  expect(eraseAt(strokes, 50, 40, 8)).toBe(strokes);
  expect(eraseAt(strokes, 503, 500, 2)).toEqual([near]);
});

it("finds the inked rows with padding, clamped to the page", () => {
  expect(inkVerticalRange([], 48)).toBeNull();
  expect(
    inkVerticalRange(
      [
        stroke([
          [0, 200],
          [10, 300],
        ]),
      ],
      48,
    ),
  ).toEqual({ top: 148, bottom: 352 });
  expect(inkVerticalRange([stroke([[0, PAGE_HEIGHT - 2]])], 48)?.bottom).toBe(PAGE_HEIGHT);
});

it("counts items and backgrounds as content, and clear keeps the background", () => {
  const withText = pageOf([], { items: [text("t")] });
  const withPdf = pageOf([], { background: { kind: "pdf", path: "a.pdf", page: 1 } });
  const sheet: NoteSheet = { pages: [pageOf(), withText, withPdf], current: 1, paper: "lined" };
  expect(pagesToAttach(sheet).indexes).toEqual([1, 2]);
  expect(sheetView(sheet).hasInk).toBe(true);
  expect(sheetView(sheet).canClear).toBe(true);
  expect(currentPage(clearPage(sheet)).items).toEqual([]);
  const onPdf = goToPage(sheet, 2);
  expect(clearPage(onPdf)).toBe(onPdf);
  expect(sheetView(onPdf)).toMatchObject({ hasInk: true, canClear: false });
  expect(currentPage(duplicatePage(sheet)).items).toEqual([text("t")]);
});

it("appends PDF pages with titles, replacing a blank sheet", () => {
  const path = "notes/Lecture 3-1a2b3c4d.pdf";
  const fresh = addPdfPages(emptySheet(), path, [1, 2]);
  expect(fresh.pages).toHaveLength(2);
  expect(fresh.current).toBe(0);
  expect(fresh.pages[1]).toMatchObject({
    background: { kind: "pdf", path, page: 2 },
    title: "Lecture 3 p.2",
  });
  const appended = addPdfPages(sheetOf([stroke([[1, 1]])]), path, [1]);
  expect(appended.pages).toHaveLength(2);
  expect(appended.current).toBe(1);
  expect(addPdfPages(appended, path, [])).toBe(appended);
});

it("attaches inked pages in order up to the cap", () => {
  const ink = [stroke([[1, 1]])];
  const sheet = sheetOf(ink, [], ink, ink, ink);
  expect(pagesToAttach(sheet, 2)).toEqual({ indexes: [0, 2], leftOut: 2 });
  expect(pagesToAttach(sheet)).toEqual({ indexes: [0, 2, 3, 4], leftOut: 0 });
});

it("lets fingers draw only until a pen has been seen", () => {
  expect(pointerDraws("touch", false)).toBe(true);
  expect(pointerDraws("touch", true)).toBe(false);
  expect(pointerDraws("pen", true)).toBe(true);
  expect(pointerDraws("mouse", true)).toBe(true);
});

it.each([
  // A quick second stroke whose first pointerup never arrived: the new stroke starts.
  [{ pointerId: 1, pointerType: "pen" }, "pen", 2, "finish-then-start"],
  [{ pointerId: 1, pointerType: "pen" }, "pen", 1, "finish-then-start"],
  // A palm holding a scroll never blocks the pen.
  [{ pointerId: 7, pointerType: "touch" }, "pen", 1, "finish-then-start"],
  [{ pointerId: 1, pointerType: "mouse" }, "mouse", 2, "finish-then-start"],
  // A palm or second finger landing mid-stroke is ignored, not a reason to drop the stroke.
  [{ pointerId: 1, pointerType: "pen" }, "touch", 7, "ignore"],
  [{ pointerId: 7, pointerType: "touch" }, "touch", 8, "ignore"],
] as const)("resolves a pointerdown during %j from %s %i to %s", (active, type, id, action) => {
  expect(pointerDownAction(active, type, id)).toBe(action);
});

it("matches only the exact launch phrases", () => {
  for (const phrase of ["start study mode", "  Study Mode ", "OPEN NOTES", "create  note sheet"]) {
    expect(isStudyModeLaunchPhrase(phrase)).toBe(true);
  }
  for (const text of [
    "create note sheet for chapter 3 summary please explain",
    "start study mode now",
    "note sheet",
    "",
  ]) {
    expect(isStudyModeLaunchPhrase(text)).toBe(false);
  }
});

it("names the PDF from the thread title and local date", () => {
  const date = new Date(2026, 10, 30);
  expect(noteSheetPdfName("Algorithms", date)).toBe("Algorithms notes 2026-11-30.pdf");
  expect(noteSheetPdfName(' a/b: "c" ', date)).toBe("a b c notes 2026-11-30.pdf");
  expect(noteSheetPdfName("", date)).toBe("Study notes 2026-11-30.pdf");
});

describe("erasedInkHashes", () => {
  it("names erased and deleted ink by the hash of its stored JSON, as the server reads it", () => {
    const stored = JSON.stringify({
      v: 1,
      current: 0,
      paper: "lined",
      pages: [
        [
          { t: "p", c: "#111111", w: 3, d: [1.5, 2.3, 0.5] },
          { t: "h", c: "#facc15", w: 24, d: [3, 4, 1] },
        ],
        [{ t: "p", c: "#222222", w: 2, d: [5, 6, 0.4] }],
      ],
    });
    const sheet = parseSheet(stored)!;
    const pagesJson = (JSON.parse(stored) as { pages: unknown[][] }).pages;
    const first = sheet.pages[0]!;
    const erased = {
      ...sheet,
      pages: [{ ...first, strokes: first.strokes.slice(1) }, sheet.pages[1]!],
    };
    expect(erasedInkHashes(sheet, erased)).toEqual([noteInkHash(pagesJson[0]![0])]);
    expect(erasedInkHashes(erased, deletePage({ ...erased, current: 1 }))).toEqual([
      noteInkHash(pagesJson[1]![0]),
    ]);
    // A page turn changes no page, so nothing is named.
    expect(erasedInkHashes(sheet, { ...sheet, current: 1 })).toEqual([]);
  });
});

describe("storage", () => {
  it("round-trips pages, the current page and paper, without history", () => {
    const sheet: NoteSheet = {
      ...sheetOf(
        [
          {
            tool: "highlighter",
            color: "#facc15",
            width: 24,
            points: [{ x: 1.23, y: 4.56, p: 0.333 }],
          },
        ],
        [],
      ),
      current: 1,
      paper: "grid",
    };
    const parsed = parseSheet(serializeSheet(sheet));
    expect(parsed?.current).toBe(1);
    expect(parsed?.paper).toBe("grid");
    expect(parsed?.pages[0]!.strokes).toEqual([
      { tool: "highlighter", color: "#facc15", width: 24, points: [{ x: 1.2, y: 4.6, p: 0.33 }] },
    ]);
    expect(parsed?.pages[0]!.past).toEqual([]);
  });

  it("accepts every paper style, old and new", () => {
    for (const paper of PAPER_STYLES) {
      expect(parseSheet(serializeSheet({ ...sheetOf([]), paper }))?.paper).toBe(paper);
    }
  });

  it("stores dark paper as an optional key that old documents lack", () => {
    const light = sheetOf([stroke([[1, 1]])]);
    const lightText = serializeSheet(light)!;
    expect(JSON.parse(lightText)).not.toHaveProperty("dark");
    const dark = setDarkPaper(light, true);
    expect(dark.dark).toBe(true);
    expect(parseSheet(serializeSheet(dark))?.dark).toBe(true);
    expect(setDarkPaper(dark, true)).toBe(dark);
    // Back to light writes exactly what a sheet without the key wrote.
    expect(serializeSheet(setDarkPaper(dark, false))).toBe(lightText);
    expect(sheetView(dark)).toMatchObject({ dark: true, pageDark: true });
  });

  it.each<[stored: unknown, dark: boolean]>([
    [undefined, false],
    [true, true],
    [false, false],
    ["true", false],
    [1, false],
    [null, false],
  ])("reads a stored dark flag of %j as %s", (stored, dark) => {
    const raw = JSON.stringify({ v: 1, current: 0, paper: "lined", dark: stored, pages: [[]] });
    const parsed = parseSheet(raw);
    expect(parsed?.dark === true).toBe(dark);
    if (!dark) expect(parsed).not.toHaveProperty("dark");
  });

  it("keeps PDF pages light on dark paper", () => {
    const dark = setDarkPaper(sheetOf([]), true);
    const pdf = pageOf([], { background: { kind: "pdf", path: "notes/a.pdf", page: 1 } });
    expect(pageShowsDark(dark, dark.pages[0]!)).toBe(true);
    expect(pageShowsDark(dark, pdf)).toBe(false);
    expect(pageShowsDark(sheetOf([]), pageOf())).toBe(false);
  });

  it("refuses to store a sheet over the size cap", () => {
    expect(serializeSheet(sheetOf([stroke([[1, 1]])]), 10)).toBeNull();
    expect(parseSheet("x".repeat(MAX_STORED_CHARS + 1))).toBeNull();
  });

  it("stores and reads back a 25-page sheet bigger than 1.5 million characters", () => {
    const dense = Array.from({ length: 12 }, (_, row) =>
      stroke(Array.from({ length: 400 }, (_, i): [number, number] => [i + 0.25, row * 30 + 0.75])),
    );
    const sheet: NoteSheet = { ...sheetOf(...Array.from({ length: 25 }, () => dense)) };
    const text = serializeSheet(sheet);
    expect(text?.length).toBeGreaterThan(1_500_000);
    expect(parseSheet(text!)?.pages).toHaveLength(25);
  });

  it("rejects malformed data and drops bad strokes", () => {
    for (const raw of [null, "not json", "[]", '{"v":2,"pages":[[]]}', '{"v":1,"pages":[]}']) {
      expect(parseSheet(raw)).toBeNull();
    }
    const parsed = parseSheet(
      JSON.stringify({
        v: 1,
        current: 7,
        paper: "wavy",
        pages: [
          [
            { t: "p", c: "#000000", w: 4, d: [1, 2, 0.5] },
            { t: "p", c: "red", w: 4, d: [1, 2, 0.5] },
            { t: "p", c: "#000000", w: 4, d: [1, 2] },
            { t: "x", c: "#000000", w: 4, d: [1, 2, 0.5] },
          ],
        ],
      }),
    );
    expect(parsed?.pages[0]!.strokes).toHaveLength(1);
    expect(parsed?.current).toBe(0);
    expect(parsed?.paper).toBe("lined");
  });
});

describe("storage of items, backgrounds, and titles", () => {
  it("keeps ink-only pages as arrays and writes the object form otherwise", () => {
    const sheet: NoteSheet = {
      pages: [
        pageOf([stroke([[1, 1]])]),
        pageOf([stroke([[2, 2]])], {
          items: [text("t", { author: "agent", text: "line one\nline two" }), image("i")],
          background: { kind: "pdf", path: "notes/a.pdf", page: 3 },
          title: "Week 1",
        }),
      ],
      current: 1,
      paper: "lined",
    };
    const raw = serializeSheet(sheet)!;
    const stored = JSON.parse(raw);
    expect(Array.isArray(stored.pages[0])).toBe(true);
    expect(stored.pages[1]).toMatchObject({
      i: [
        {
          k: "t",
          id: "t",
          x: 100,
          y: 200,
          w: 400,
          text: "line one\nline two",
          z: 40,
          c: "#2563eb",
          a: "a",
        },
        { k: "i", id: "i", x: 10, y: 20, w: 300, h: 150, src: PIXEL },
      ],
      b: { k: "pdf", path: "notes/a.pdf", page: 3 },
      n: "Week 1",
    });
    expect(stored.pages[1].s).toHaveLength(1);
    const parsed = parseSheet(raw)!;
    expect(parsed.pages[1]!.items).toEqual(sheet.pages[1]!.items);
    expect(parsed.pages[1]!.background).toEqual(sheet.pages[1]!.background);
    expect(parsed.pages[1]!.title).toBe("Week 1");
    expect(parsed.pages[0]!.items).toEqual([]);
    expect(serializeSheet(parsed)).toBe(raw);
  });

  it("drops invalid items, backgrounds, and repeated ids without rejecting the sheet", () => {
    const good = { k: "t", id: "a", x: 1, y: 2, w: 300, text: "hi", z: 32, c: "#111827", a: "m" };
    const parsed = parseSheet(
      JSON.stringify({
        v: 1,
        current: 0,
        paper: "lined",
        pages: [
          {
            s: [{ t: "p", c: "#000000", w: 4, d: [1, 2, 0.5] }, { t: "x" }],
            i: [
              good,
              { ...good },
              { ...good, id: "b", text: "   " },
              { ...good, id: "c", text: "x".repeat(4001) },
              { ...good, id: "d", c: "blue" },
              { ...good, id: "e", a: "robot" },
              { ...good, id: "f", z: 0 },
              { ...good, id: "g", x: "1" },
              { ...good, id: "" },
              { k: "i", id: "h", x: 0, y: 0, w: 10, h: 10, src: "https://example.com/a.png" },
              { k: "i", id: "j", x: 0, y: 0, w: 10, h: 10, src: "data:image/gif;base64,R0lG" },
              { k: "i", id: "k", x: 0, y: 0, w: 10, h: 0, src: PIXEL },
              { k: "i", id: "l", x: 0, y: 0, w: 10, h: 10, src: PIXEL },
              { k: "z", id: "m" },
            ],
            b: { k: "pdf", path: "a.pdf", page: 0 },
            n: 42,
          },
          { s: [], b: { k: "pdf", path: "b.pdf", page: 1 }, n: "  Slides  " },
          { i: "nope" },
        ],
      }),
    );
    expect(parsed).not.toBeNull();
    const [first, second, third] = parsed!.pages;
    expect(first!.strokes).toHaveLength(1);
    expect(first!.items.map((item) => item.id)).toEqual(["a", "l"]);
    expect(first!.background).toBeUndefined();
    expect(first!.title).toBeUndefined();
    expect(second!.background).toEqual({ kind: "pdf", path: "b.pdf", page: 1 });
    expect(second!.title).toBe("Slides");
    expect(third!.strokes).toEqual([]);
    expect(parseSheet('{"v":1,"pages":[[], 5]}')).toBeNull();
  });

  it("keeps at most the per-page item cap", () => {
    const items = Array.from({ length: MAX_PAGE_ITEMS + 5 }, (_, k) => ({
      k: "t",
      id: `t${k}`,
      x: 0,
      y: 0,
      w: 100,
      text: "x",
      z: 20,
      c: "#000000",
      a: "a",
    }));
    const parsed = parseSheet(JSON.stringify({ v: 1, pages: [{ s: [], i: items }] }));
    expect(parsed!.pages[0]!.items).toHaveLength(MAX_PAGE_ITEMS);
  });
});

describe("items", () => {
  const measure = (value: string) => value.length * 10;

  it("measures a text item's laid-out height, taller where math is tall", () => {
    const box = { width: 50, size: 10 };
    expect(textItemHeight({ ...box, text: "aa bb cc" }, measure)).toBe(26);
    // A word wider than the box breaks between characters: abc / def / g x.
    expect(textItemHeight({ ...box, width: 30, text: "abcdefg x" }, measure)).toBe(39);
    const wide = { width: 400, size: 10 };
    const plain = textItemHeight({ ...wide, text: "f(n) = n/2" }, measure);
    const fraction = textItemHeight({ ...wide, text: "$f(n) = \\frac{n}{2}$" }, measure);
    expect(fraction).toBeGreaterThan(plain);
    expect(textItemHeight({ ...box, text: "$$\\sum_{i=1}^{n} i$$" })).toBeGreaterThan(2 * 13);
  });

  it("keeps typing in an agent box, and under a sheet replaced beneath an open box", () => {
    const agent = text("a", { author: "agent" });
    expect(upsertTextItem([agent], { ...agent, text: "mine" })[0]).toMatchObject({ author: "me" });
    const sheet = (current: number, ...ids: ReadonlyArray<ReadonlyArray<string>>) => ({
      ...emptySheet(),
      current,
      pages: ids.map((page) => ({ ...pageOf(), items: page.map((id) => text(id)) })),
    });
    const before = sheet(1, [], ["a"]);
    const turned = adoptUnderTextBox(before, sheet(0, ["new"], ["a"]), text("a"), "typed");
    expect(turned.close).toBe(true);
    expect(turned.sheet.pages[1]!.items).toMatchObject([{ id: "a", text: "typed" }]);
    expect(turned.sheet.pages[0]!.items).toHaveLength(1);
    const rewritten = adoptUnderTextBox(before, sheet(1, [], ["new"]), text("a"), "hello");
    expect(rewritten).toMatchObject({ close: true });
    expect(rewritten.sheet.pages[1]!.items.map((item) => item.id)).toEqual(["new"]);
    const same = sheet(1, [], ["a", "new"]);
    expect(adoptUnderTextBox(before, same, text("a"), "typed")).toEqual({
      sheet: same,
      close: false,
    });
  });

  it("upserts text items by id and removes blank ones", () => {
    const items = [text("a"), image("b")];
    const added = upsertTextItem(items, text("c", { text: "new" }));
    expect(added.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(upsertTextItem(items, text("a"))).toBe(items);
    expect(upsertTextItem(items, text("a", { text: "edited" }))[0]).toMatchObject({
      text: "edited",
    });
    expect(upsertTextItem(items, text("a", { text: " \n" })).map((item) => item.id)).toEqual(["b"]);
    expect(upsertTextItem(items, text("z", { text: "" }))).toBe(items);
    const full = Array.from({ length: MAX_PAGE_ITEMS }, (_, k) => text(`t${k}`));
    expect(addItems(full, [text("more")])).toBe(full);
  });

  it("moves and scales only the chosen items", () => {
    const items = [text("a"), image("b")];
    const moved = translateItems(items, new Set(["b"]), 5, -5);
    expect(moved[0]).toBe(items[0]);
    expect(moved[1]).toMatchObject({ x: 15, y: 15 });
    const scaled = scaleItems(items, new Set(["a", "b"]), 2, { x: 0, y: 0 });
    expect(scaled[0]).toMatchObject({ x: 200, y: 400, width: 800, size: 80 });
    expect(scaled[1]).toMatchObject({ x: 20, y: 40, width: 600, height: 300 });
  });

  it("hit-tests the topmost box and covers boxes in the export range", () => {
    const rects = [
      { id: "under", x: 0, y: 0, width: 100, height: 100 },
      { id: "over", x: 50, y: 50, width: 100, height: 100 },
    ];
    expect(itemAt(rects, 60, 60)).toBe("over");
    expect(itemAt(rects, 10, 10)).toBe("under");
    expect(itemAt(rects, 500, 500)).toBeNull();
    expect(contentVerticalRange([], rects, 10)).toEqual({ top: 0, bottom: 160 });
    expect(contentVerticalRange([], [], 10)).toBeNull();
    expect(contentVerticalRange([stroke([[0, 400]])], rects, 10)?.bottom).toBe(414);
  });

  it.each<[name: string, page: ReturnType<typeof pageOf>, agent: boolean]>([
    ["an empty page", pageOf(), false],
    ["my text and ink", pageOf([stroke([[1, 1]])], { items: [text("t")] }), false],
    ["agent text", pageOf([], { items: [text("t", { author: "agent" })] }), true],
    ["ink in the agent's colour", pageOf([{ ...stroke([[1, 1]]), color: "#7c3aed" }]), true],
  ])("marks agent content: %s", (_, page, agent) => {
    expect(pageHasAgentContent(page)).toBe(agent);
  });

  it("fingerprints items and backgrounds, and nothing for ink-only pages", () => {
    expect(pageExtrasFingerprint(pageOf([stroke([[1, 1]])]))).toBeNull();
    const a = pageExtrasFingerprint(pageOf([], { items: [text("a")] }));
    const b = pageExtrasFingerprint(pageOf([], { items: [text("a", { text: "changed" })] }));
    expect(a).not.toBeNull();
    expect(a).not.toBe(b);
  });
});

describe("paper", () => {
  it("lays out each paper style", () => {
    expect(paperGeometry("blank")).toEqual({ kind: "blank" });
    expect(paperGeometry("grid")).toEqual({ kind: "grid", step: 40 });
    expect(paperGeometry("dots")).toEqual({ kind: "dots", step: 40 });
    const steps = (["narrow", "lined", "wide"] as const).map((paper) => {
      const geometry = paperGeometry(paper);
      return geometry.kind === "ruled" ? geometry.step : 0;
    });
    expect(steps).toEqual([36, 48, 64]);
    expect(paperGeometry("cornell")).toEqual({
      kind: "ruled",
      step: 48,
      left: 264,
      bottom: 1312,
      cornell: true,
    });
  });

  it.each<[PaperStyle, { x: number; y: number }, { x: number; y: number }]>([
    ["blank", { x: 13, y: 47 }, { x: 13, y: 47 }],
    ["grid", { x: 13, y: 47 }, { x: 0, y: 40 }],
    ["dots", { x: 61, y: 99 }, { x: 80, y: 80 }],
    ["grid", { x: 1199, y: 1599 }, { x: 1200, y: 1600 }],
    ["lined", { x: 13, y: 52 }, { x: 13, y: 48 }],
    ["lined", { x: 13, y: 70 }, { x: 13, y: 70 }],
    ["lined", { x: 13, y: 4 }, { x: 13, y: 4 }],
    ["narrow", { x: 5, y: 80 }, { x: 5, y: 72 }],
    ["wide", { x: 5, y: 120 }, { x: 5, y: 128 }],
    ["cornell", { x: 500, y: 1300 }, { x: 500, y: 1296 }],
    ["cornell", { x: 500, y: 1340 }, { x: 500, y: 1340 }],
  ])("snaps on %s paper: %o -> %o", (paper, point, expected) => {
    expect(snapToPaper({ ...point, p: 0.7 }, paper)).toEqual({ ...expected, p: 0.7 });
  });

  it("snaps shape corners and ends only on grid and dots", () => {
    const rectangle = { kind: "rectangle", x: 38, y: 43, width: 81, height: 79 } as const;
    expect(snapShape(rectangle, "grid")).toEqual({
      kind: "rectangle",
      x: 40,
      y: 40,
      width: 80,
      height: 80,
    });
    expect(snapShape(rectangle, "lined")).toBe(rectangle);
    const line = { kind: "line", from: { x: 3, y: 2 }, to: { x: 158, y: 79 } } as const;
    expect(snapShape(line, "dots")).toEqual({
      kind: "line",
      from: { x: 0, y: 0 },
      to: { x: 160, y: 80 },
    });
    const tiny = { kind: "rectangle", x: 41, y: 41, width: 10, height: 10 } as const;
    expect(snapShape(tiny, "grid")).toBe(tiny);
    const ellipse = { kind: "ellipse", cx: 33, cy: 33, rx: 20, ry: 10 } as const;
    expect(snapShape(ellipse, "grid")).toBe(ellipse);
  });
});

describe("PDF", () => {
  const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
  const indexOfBytes = (haystack: Uint8Array, needle: Uint8Array) => {
    outer: for (let start = 0; start <= haystack.length - needle.length; start++) {
      for (let offset = 0; offset < needle.length; offset++) {
        if (haystack[start + offset] !== needle[offset]) continue outer;
      }
      return start;
    }
    return -1;
  };

  it("writes one page per JPEG with a consistent xref and the JPEG bytes intact", () => {
    const jpegs = [
      new Uint8Array([0xff, 0xd8, 0x00, 0x80, 0xfe, 0x0a, 0xff, 0xd9]),
      new Uint8Array([0xff, 0xd8, 0x11, 0x22, 0x33, 0xff, 0xd9]),
    ];
    const pdf = buildJpegPdf([
      { jpeg: jpegs[0]!, width: 2400, height: 3200 },
      { jpeg: jpegs[1]!, width: 1200, height: 1600 },
    ]);
    const text = latin1(pdf);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(2);
    expect(text).toContain("/Count 2");
    expect(text).toContain("/MediaBox [0 0 595.28 793.71]");

    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 5)).toBe("xref\n");
    const xref = /xref\n0 (\d+)\n([\s\S]*?)trailer/.exec(text.slice(startxref));
    const entries = xref![2]!.match(/.{20}/gs)!;
    expect(entries).toHaveLength(Number(xref![1]));
    entries.slice(1).forEach((entry, index) => {
      const offset = Number(entry.slice(0, 10));
      expect(text.slice(offset).startsWith(`${index + 1} 0 obj\n`)).toBe(true);
    });

    for (const jpeg of jpegs) {
      const at = indexOfBytes(pdf, jpeg);
      expect(at).toBeGreaterThan(0);
      expect(text.slice(at - 7, at)).toBe("stream\n");
      expect(text.slice(at + jpeg.length, at + jpeg.length + 10)).toBe("\nendstream");
    }
  });
});
