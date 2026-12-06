import { describe, expect, it } from "vite-plus/test";

import { emptySheet, type NoteStroke, pageOf, serializeSheet } from "./NoteSheet.logic";
import {
  chooseSendSheet,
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

describe("chooseSendSheet", () => {
  const synced = { revision: 4, dirty: false };
  it.each([
    [
      "unsaved ink on this device",
      { revision: 4, dirty: true },
      null,
      { revision: 5, hasDocument: true },
      "local",
    ],
    ["an open sheet that does not sync", "unsynced", null, null, "local"],
    [
      "another device saved since this sheet synced",
      synced,
      null,
      { revision: 5, hasDocument: true },
      "server",
    ],
    ["this sheet is current", synced, null, { revision: 4, hasDocument: false }, "local"],
    ["server unreachable, sheet open here", synced, null, null, "local"],
    [
      "no sheet open here, server has one",
      null,
      null,
      { revision: 2, hasDocument: true },
      "server",
    ],
    [
      "no sheet open here, earlier fetch still current",
      null,
      2,
      { revision: 2, hasDocument: false },
      "cached",
    ],
    ["no sheet anywhere", null, null, { revision: 0, hasDocument: false }, "none"],
    ["no sheet open here, server unreachable", null, 2, null, "none"],
  ] as const)("%s", (_name, local, cachedRevision, server, expected) => {
    expect(chooseSendSheet({ local, cachedRevision, server })).toBe(expected);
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
  const source = (
    fingerprint: string | null,
    render = () => Promise.resolve(file),
    syncPoint: () => { revision: number; dirty: boolean } | null = () => null,
  ) => ({ fingerprint: () => fingerprint, render, syncPoint });
  const inkedDocument = (current: number) =>
    serializeSheet({
      ...emptySheet(),
      pages: [pageOf([stroke([[1, 1]])]), pageOf([stroke([[5, 5]])]), pageOf([stroke([[9, 9]])])],
      current,
    })!;
  const server = (revision: number, document: string | null) => {
    const asked: Array<number | undefined> = [];
    const rendered: number[] = [];
    return {
      asked,
      rendered,
      copy: {
        fetch: (since: number | undefined) => {
          asked.push(since);
          return Promise.resolve(
            since !== undefined && revision <= since
              ? { revision, document: null }
              : { revision, document },
          );
        },
        render: (sheet: { current: number }) => {
          rendered.push(sheet.current);
          return Promise.resolve(new File(["png"], `notes-page-${sheet.current + 1}.png`));
        },
      },
    };
  };

  it("offers a changed page once, until its ink changes again", async () => {
    const threadKey = "env:once";
    const unregister = registerNoteSheetPageSource(threadKey, source("0:1:a"));
    const page = await noteSheetPageForSend(threadKey, [], null);
    expect(page).toEqual({ file, fingerprint: "0:1:a" });
    markNoteSheetPageSent(threadKey, "0:1:a");
    expect(await noteSheetPageForSend(threadKey, [], null)).toBeNull();
    unregister();
    registerNoteSheetPageSource(threadKey, source("0:1:b"));
    expect(await noteSheetPageForSend(threadKey, [], null)).toEqual({ file, fingerprint: "0:1:b" });
  });

  it("is null without any sheet, or with a note page already attached", () => {
    expect(noteSheetPageForSend("env:none", [], null)).toBeNull();
    registerNoteSheetPageSource("env:manual", source("0:1:a"));
    expect(noteSheetPageForSend("env:manual", ["notes-page-1.png"], null)).toBeNull();
  });

  it("resolves to null when rendering fails", async () => {
    registerNoteSheetPageSource(
      "env:fails",
      source("0:1:a", () => {
        throw new Error("Canvas is unavailable.");
      }),
    );
    expect(await noteSheetPageForSend("env:fails", [], null)).toBeNull();
  });

  it("leaves a newer panel's registration in place when an older one unregisters", async () => {
    const unregisterOld = registerNoteSheetPageSource("env:remount", source("0:1:old"));
    registerNoteSheetPageSource("env:remount", source("0:1:new"));
    unregisterOld();
    expect((await noteSheetPageForSend("env:remount", [], null))?.fingerprint).toBe("0:1:new");
  });

  it("sends the page another device is on when no sheet is open here, once per change", async () => {
    const ipad = server(3, inkedDocument(2));
    const first = await noteSheetPageForSend("env:mac", [], ipad.copy);
    expect(first?.file.name).toBe("notes-page-3.png");
    markNoteSheetPageSent("env:mac", first!.fingerprint);
    expect(await noteSheetPageForSend("env:mac", [], ipad.copy)).toBeNull();
    expect(ipad.asked).toEqual([undefined, 3]);
  });

  it("prefers another device's newer save over this device's stale open sheet", async () => {
    registerNoteSheetPageSource(
      "env:stale",
      source("0:1:mac", undefined, () => ({ revision: 2, dirty: false })),
    );
    const ipad = server(5, inkedDocument(1));
    expect((await noteSheetPageForSend("env:stale", [], ipad.copy))?.file.name).toBe(
      "notes-page-2.png",
    );
    expect(ipad.asked).toEqual([2]);
  });

  it("keeps this device's unsaved ink without asking the server", async () => {
    registerNoteSheetPageSource(
      "env:drawing",
      source("0:1:here", undefined, () => ({ revision: 2, dirty: true })),
    );
    const ipad = server(5, inkedDocument(1));
    expect(await noteSheetPageForSend("env:drawing", [], ipad.copy)).toEqual({
      file,
      fingerprint: "0:1:here",
    });
    expect(ipad.asked).toEqual([]);
  });
});
