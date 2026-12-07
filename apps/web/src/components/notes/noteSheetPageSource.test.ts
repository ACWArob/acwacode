import { describe, expect, it } from "vite-plus/test";

import { emptySheet, type NoteStroke, pageOf, serializeSheet } from "./NoteSheet.logic";
import {
  chooseSendSheet,
  fingerprintStrokes,
  markNoteSheetPageSent,
  noteSheetPageForSend,
  refreshNoteSheetServerCopy,
  refreshNoteSheetServerCopyNow,
  registerNoteSheetPageSource,
  requestedNotePage,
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
    ["unsaved ink on this device", { revision: 4, dirty: true }, 5, "local"],
    ["an open sheet that does not sync", "unsynced", 5, "local"],
    ["another device saved since this sheet synced", synced, 5, "server"],
    ["this sheet is current", synced, 4, "local"],
    ["no server copy yet, sheet open here", synced, null, "local"],
    ["no sheet open here, server copy known", null, 2, "server"],
    ["no sheet anywhere", null, null, "none"],
  ] as const)("%s", (_name, local, serverRevision, expected) => {
    expect(chooseSendSheet({ local, serverRevision })).toBe(expected);
  });
});

describe("requestedNotePage", () => {
  it.each([
    ["check my work on page 3", 3],
    ["Look at Page #12 please", 12],
    ["page 2.", 2],
    ["what's on page no. 4?", 4],
    ["check my work", null],
    ["pages 2 and 3", null],
    ["page 0", null],
    ["homepage 5", null],
  ])("%s → %s", (text, page) => {
    expect(requestedNotePage(text)).toBe(page);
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
  ) => ({ fingerprint: () => fingerprint, render, syncPoint, pageCount: () => 1 });
  const inkedDocument = (current: number) =>
    serializeSheet({
      ...emptySheet(),
      pages: [pageOf([stroke([[1, 1]])]), pageOf([stroke([[5, 5]])]), pageOf([stroke([[9, 9]])])],
      current,
    })!;
  const server = (revision: number, document: string | null) => {
    const asked: Array<number | undefined> = [];
    return {
      asked,
      fetch: (since: number | undefined) => {
        asked.push(since);
        return Promise.resolve(
          since !== undefined && revision <= since
            ? { revision, document: null }
            : { revision, document },
        );
      },
    };
  };
  const renderServer = (sheet: { current: number }, pageIndex = sheet.current) =>
    Promise.resolve(new File(["png"], `notes-page-${pageIndex + 1}.png`));

  it("sends the page the message names instead of the current one", async () => {
    const rendered: Array<number | undefined> = [];
    registerNoteSheetPageSource("env:named", {
      fingerprint: (pageIndex?: number) => `${pageIndex ?? 0}:1:a`,
      render: (pageIndex?: number) => {
        rendered.push(pageIndex);
        return Promise.resolve(file);
      },
      syncPoint: () => null,
      pageCount: () => 3,
    });
    markNoteSheetPageSent("env:named", "0:1:a");
    expect(await noteSheetPageForSend("env:named", [], null, 3)).toEqual({
      file,
      fingerprint: "2:1:a",
      named: true,
    });
    // Asking again still sends it; a page number past the end falls back to the current page.
    expect((await noteSheetPageForSend("env:named", [], null, 3))?.fingerprint).toBe("2:1:a");
    expect(noteSheetPageForSend("env:named", [], null, 9)).toBeNull();
    expect(rendered).toEqual([2, 2]);
  });

  it("sends the named page from another device's sheet", async () => {
    await refreshNoteSheetServerCopy("env:named-server", server(3, inkedDocument(0)).fetch);
    expect((await noteSheetPageForSend("env:named-server", [], renderServer, 2))?.file.name).toBe(
      "notes-page-2.png",
    );
  });

  it("offers a changed page once, until its ink changes again", async () => {
    const threadKey = "env:once";
    const unregister = registerNoteSheetPageSource(threadKey, source("0:1:a"));
    const page = await noteSheetPageForSend(threadKey, [], null);
    expect(page).toEqual({ file, fingerprint: "0:1:a" });
    markNoteSheetPageSent(threadKey, "0:1:a");
    expect(noteSheetPageForSend(threadKey, [], null)).toBeNull();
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
    expect(noteSheetPageForSend("env:mac", [], renderServer)).toBeNull();
    await refreshNoteSheetServerCopy("env:mac", ipad.fetch);
    const first = await noteSheetPageForSend("env:mac", [], renderServer);
    expect(first?.file.name).toBe("notes-page-3.png");
    markNoteSheetPageSent("env:mac", first!.fingerprint);
    await refreshNoteSheetServerCopy("env:mac", ipad.fetch);
    expect(noteSheetPageForSend("env:mac", [], renderServer)).toBeNull();
    expect(ipad.asked).toEqual([undefined, 3]);
  });

  it("prefers another device's newer save over this device's stale open sheet", async () => {
    registerNoteSheetPageSource(
      "env:stale",
      source("0:1:mac", undefined, () => ({ revision: 2, dirty: false })),
    );
    const ipad = server(5, inkedDocument(1));
    await refreshNoteSheetServerCopy("env:stale", ipad.fetch);
    expect((await noteSheetPageForSend("env:stale", [], renderServer))?.file.name).toBe(
      "notes-page-2.png",
    );
    expect(ipad.asked).toEqual([2]);
  });

  it("waits for a fetch started after the send, not one already in flight", async () => {
    let saved = { revision: 3, document: inkedDocument(0) };
    const releases: Array<() => void> = [];
    const fetch = (since: number | undefined) =>
      new Promise<{ revision: number; document: string | null }>((resolve) =>
        releases.push(() =>
          resolve(
            since !== undefined && saved.revision <= since ? { ...saved, document: null } : saved,
          ),
        ),
      );
    const inFlight = refreshNoteSheetServerCopy("env:check", fetch);
    // The iPad saves page 3 while a prefetch from before is still on its way.
    saved = { revision: 4, document: inkedDocument(2) };
    let settled = false;
    const fresh = refreshNoteSheetServerCopyNow("env:check", fetch).then(() => {
      settled = true;
    });
    releases[0]!();
    await inFlight;
    expect(settled).toBe(false);
    releases[1]!();
    await fresh;
    expect((await noteSheetPageForSend("env:check", [], renderServer))?.file.name).toBe(
      "notes-page-3.png",
    );
  });

  it("keeps this device's unsaved ink over a newer server copy", async () => {
    let dirty = false;
    registerNoteSheetPageSource(
      "env:drawing",
      source("0:1:here", undefined, () => ({ revision: 2, dirty })),
    );
    await refreshNoteSheetServerCopy("env:drawing", server(5, inkedDocument(1)).fetch);
    dirty = true;
    expect(await noteSheetPageForSend("env:drawing", [], renderServer)).toEqual({
      file,
      fingerprint: "0:1:here",
    });
  });
});
