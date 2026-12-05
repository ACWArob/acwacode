import { describe, expect, it } from "vite-plus/test";

import type { NoteStroke } from "./NoteSheet.logic";
import {
  fingerprintStrokes,
  markNoteSheetPageSent,
  noteSheetPageForSend,
  registerNoteSheetPageSource,
  shouldAutoAttach,
} from "./noteSheetPageSource";

const stroke = (points: Array<[number, number]>, overrides: Partial<NoteStroke> = {}) =>
  ({
    tool: "pen",
    color: "#111827",
    width: 4,
    points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
    ...overrides,
  }) satisfies NoteStroke;

describe("shouldAutoAttach", () => {
  const base = {
    enabled: true,
    fingerprint: "0:1:abc",
    lastSent: undefined,
    alreadyAttachedNoteImage: false,
  };
  it.each([
    ["new ink, never sent", base, true],
    ["ink changed since last send", { ...base, lastSent: "0:1:old" }, true],
    ["unchanged since last send", { ...base, lastSent: "0:1:abc" }, false],
    ["toggle off", { ...base, enabled: false }, false],
    ["page has no ink", { ...base, fingerprint: null }, false],
    ["a note page is already attached", { ...base, alreadyAttachedNoteImage: true }, false],
  ])("%s", (_name, input, expected) => {
    expect(shouldAutoAttach(input)).toBe(expected);
  });
});

describe("fingerprintStrokes", () => {
  const page = [stroke([[10, 10]]), stroke([[20, 20]])];
  it("is null for an empty page", () => {
    expect(fingerprintStrokes([], 0)).toBeNull();
  });
  it("is stable for equal ink in fresh arrays", () => {
    expect(fingerprintStrokes([...page], 0)).toBe(
      fingerprintStrokes([stroke([[10, 10]]), stroke([[20, 20]])], 0),
    );
  });
  it.each([
    ["another page", page, 1],
    ["a stroke erased", page.slice(0, 1), 0],
    ["a point moved", [stroke([[10, 11]]), page[1]!], 0],
    ["a colour changed", [stroke([[10, 10]], { color: "#2563eb" }), page[1]!], 0],
    ["a width changed", [stroke([[10, 10]], { width: 8 }), page[1]!], 0],
    ["strokes reordered", [page[1]!, page[0]!], 0],
  ] as const)("changes for %s", (_name, strokes, index) => {
    expect(fingerprintStrokes(strokes, index)).not.toBe(fingerprintStrokes(page, 0));
  });
});

describe("noteSheetPageForSend", () => {
  const file = new File(["png"], "notes-page-1.png", { type: "image/png" });
  const source = (fingerprint: string | null, render = () => Promise.resolve(file)) => ({
    fingerprint: () => fingerprint,
    render,
  });

  it("offers a changed page once, until its ink changes again", async () => {
    const threadKey = "env:once";
    const unregister = registerNoteSheetPageSource(threadKey, source("0:1:a"));
    const page = await noteSheetPageForSend(threadKey, []);
    expect(page).toEqual({ file, fingerprint: "0:1:a" });
    markNoteSheetPageSent(threadKey, "0:1:a");
    expect(noteSheetPageForSend(threadKey, [])).toBeNull();
    unregister();
    registerNoteSheetPageSource(threadKey, source("0:1:b"));
    expect(await noteSheetPageForSend(threadKey, [])).toEqual({ file, fingerprint: "0:1:b" });
  });

  it("is null without an open sheet, or with a note page already attached", () => {
    expect(noteSheetPageForSend("env:none", [])).toBeNull();
    registerNoteSheetPageSource("env:manual", source("0:1:a"));
    expect(noteSheetPageForSend("env:manual", ["notes-page-1.png"])).toBeNull();
  });

  it("resolves to null when rendering fails", async () => {
    registerNoteSheetPageSource(
      "env:fails",
      source("0:1:a", () => {
        throw new Error("Canvas is unavailable.");
      }),
    );
    expect(await noteSheetPageForSend("env:fails", [])).toBeNull();
  });

  it("leaves a newer panel's registration in place when an older one unregisters", async () => {
    const unregisterOld = registerNoteSheetPageSource("env:remount", source("0:1:old"));
    registerNoteSheetPageSource("env:remount", source("0:1:new"));
    unregisterOld();
    expect((await noteSheetPageForSend("env:remount", []))?.fingerprint).toBe("0:1:new");
  });
});
