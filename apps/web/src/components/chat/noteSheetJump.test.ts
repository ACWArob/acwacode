import { describe, expect, it } from "vite-plus/test";

import {
  clearNoteSheetJump,
  noteSheetPagesLabel,
  readNoteSheetJump,
  requestNoteSheetJump,
} from "./noteSheetJump";

describe("noteSheetPagesLabel", () => {
  it.each([
    [{ firstPageIndex: 0, pageCount: 1 }, "Page 1"],
    [{ firstPageIndex: 3, pageCount: 1 }, "Page 4"],
    [{ firstPageIndex: 3, pageCount: 2 }, "Pages 4–5"],
    [{ firstPageIndex: 9, pageCount: 3 }, "Pages 10–12"],
  ])("%o → %s", (pages, label) => {
    expect(noteSheetPagesLabel(pages)).toBe(label);
  });
});

describe("note sheet jump requests", () => {
  it("keeps the latest request per thread and clears only the one the sheet applied", () => {
    const first = { pageIndex: 3, revision: 7 };
    const second = { pageIndex: 5, revision: 8 };
    requestNoteSheetJump("env:thread", first);
    requestNoteSheetJump("env:thread", second);
    expect(readNoteSheetJump("env:other")).toBeNull();
    clearNoteSheetJump("env:thread", first);
    expect(readNoteSheetJump("env:thread")).toBe(second);
    clearNoteSheetJump("env:thread", second);
    expect(readNoteSheetJump("env:thread")).toBeNull();
  });
});
