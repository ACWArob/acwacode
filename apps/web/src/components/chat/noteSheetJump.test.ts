import { describe, expect, it } from "vite-plus/test";

import {
  clearNoteSheetJump,
  noteSheetJumpStep,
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

describe("noteSheetJumpStep", () => {
  it.each([
    ["shows a page the sheet has", { pageIndex: 1 }, 100, "show"],
    ["waits for a chip's page", { pageIndex: 3 }, 100, "wait"],
    ["fetches a remote turn's missing page", { pageIndex: 3, expiresAt: 200 }, 100, "fetch"],
    ["drops a remote turn that came too late", { pageIndex: 1, expiresAt: 200 }, 201, "drop"],
  ] as const)("%s", (_name, request, now, step) => {
    expect(noteSheetJumpStep({ revision: 0, ...request }, 3, now)).toBe(step);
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
