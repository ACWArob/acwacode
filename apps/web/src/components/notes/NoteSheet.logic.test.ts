import { describe, expect, it } from "vite-plus/test";

import {
  addPage,
  buildJpegPdf,
  clearPage,
  currentPage,
  deletePage,
  duplicatePage,
  editPage,
  emptySheet,
  eraseAt,
  goToPage,
  inkVerticalRange,
  isStudyModeLaunchPhrase,
  MAX_STORED_CHARS,
  type NoteSheet,
  type NoteStroke,
  noteSheetPdfName,
  PAGE_HEIGHT,
  pageOf,
  pagesToAttach,
  PAPER_STYLES,
  paperGeometry,
  type PaperStyle,
  parseSheet,
  pointerDraws,
  redoPage,
  serializeSheet,
  snapShape,
  snapToPaper,
  undoPage,
  updateCurrentPage,
} from "./NoteSheet.logic";

const stroke = (points: Array<[number, number]>, width = 4): NoteStroke => ({
  tool: "pen",
  color: "#111827",
  width,
  points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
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

  it("refuses to store a sheet over the size cap", () => {
    expect(serializeSheet(sheetOf([stroke([[1, 1]])]), 10)).toBeNull();
    expect(parseSheet("x".repeat(MAX_STORED_CHARS + 1))).toBeNull();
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
