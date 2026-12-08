import { describe, expect, it } from "vite-plus/test";

import { emptySheet, type NoteSheet, pageOf, parseSheet, serializeSheet } from "./NoteSheet.logic";
import {
  bytesToBase64,
  initialSyncState,
  mergeSheets,
  NOTE_SHEET_PUSH_INTERVAL_MS,
  type NoteSheetSyncState,
  onLocalEdit,
  onSaveOk,
  onServerLoaded,
  onViewChange,
  parseSyncMeta,
  shouldPush,
} from "./noteSheetSync.logic";

const stroke = (x: number) => ({
  tool: "pen" as const,
  color: "#111827",
  width: 4,
  points: [
    { x, y: 10, p: 0.5 },
    { x: x + 5, y: 20, p: 0.5 },
  ],
});

const doc = (...pages: number[][]): string => {
  const sheet: NoteSheet = {
    ...emptySheet(),
    pages: pages.map((xs) => pageOf(xs.map(stroke))),
  };
  return serializeSheet(sheet)!;
};

const textItem = (text: string) => ({
  kind: "text" as const,
  id: `item-${text}`,
  x: 10,
  y: 10,
  width: 200,
  text,
  size: 16,
  color: "#111827",
  author: "agent" as const,
});

/** A sheet whose pages hold only typed text, as an agent's page does. */
const textDoc = (...texts: string[]): string =>
  serializeSheet({
    ...emptySheet(),
    pages: texts.map((text) => pageOf([], { items: [textItem(text)] })),
  })!;

const pageXs = (serialized: string) =>
  parseSheet(serialized)!.pages.map((page) => page.strokes.map((entry) => entry.points[0]!.x));

const state = (overrides: Partial<NoteSheetSyncState>): NoteSheetSyncState => ({
  localDoc: null,
  localDirty: false,
  baseRevision: 0,
  serverDoc: null,
  ...overrides,
});

describe("initialSyncState", () => {
  it("treats existing ink as unsynced only when no sync was ever recorded", () => {
    expect(initialSyncState(doc([1]), null).localDirty).toBe(true);
    expect(initialSyncState(doc([]), null).localDirty).toBe(false);
    expect(initialSyncState(textDoc("typed"), null).localDirty).toBe(true);
    expect(initialSyncState(doc([1]), { baseRevision: 4, dirty: false })).toMatchObject({
      localDirty: false,
      baseRevision: 4,
    });
  });
});

describe("onServerLoaded", () => {
  it("adopts the server sheet over an empty local one", () => {
    const server = doc([1]);
    for (const local of [null, doc([])]) {
      const result = onServerLoaded(initialSyncState(local, null), {
        document: server,
        revision: 3,
      });
      expect(result.decision).toEqual({ kind: "adopt", document: server });
      expect(result.state).toEqual({
        localDoc: server,
        localDirty: false,
        baseRevision: 3,
        serverDoc: server,
      });
    }
  });

  it("adopts the server sheet when local has no unsynced edits", () => {
    const result = onServerLoaded(state({ localDoc: doc([1]), baseRevision: 2 }), {
      document: doc([2]),
      revision: 5,
    });
    expect(result.decision).toEqual({ kind: "adopt", document: doc([2]) });
  });

  it("keeps dirty local edits made on the server's revision, still dirty for a push", () => {
    const local = doc([1, 2]);
    const result = onServerLoaded(state({ localDoc: local, localDirty: true, baseRevision: 2 }), {
      document: doc([1]),
      revision: 2,
    });
    expect(result.decision).toEqual({ kind: "keep" });
    expect(result.state).toMatchObject({ localDoc: local, localDirty: true, baseRevision: 2 });
  });

  it("keeps local ink as the first version when the server has none", () => {
    const local = doc([1]);
    const result = onServerLoaded(initialSyncState(local, null), { document: null, revision: 0 });
    expect(result.decision).toEqual({ kind: "keep" });
    expect(result.state).toMatchObject({ localDoc: local, localDirty: true, baseRevision: 0 });
  });

  it("marks local clean when the server already has the same sheet", () => {
    const local = doc([1]);
    const result = onServerLoaded(state({ localDoc: local, localDirty: true, baseRevision: 1 }), {
      document: local,
      revision: 2,
    });
    expect(result.decision).toEqual({ kind: "keep" });
    expect(result.state).toMatchObject({ localDirty: false, baseRevision: 2 });
  });

  it("on divergence keeps local ink first and appends the other device's pages", () => {
    const local = doc([1], [2]);
    const server = doc([1], [9]);
    const result = onServerLoaded(state({ localDoc: local, localDirty: true, baseRevision: 1 }), {
      document: server,
      revision: 3,
    });
    expect(result.decision.kind).toBe("merge");
    if (result.decision.kind !== "merge") return;
    expect(result.decision.conflictCopy).toBe(server);
    expect(pageXs(result.decision.document)).toEqual([[1], [2], [9]]);
    expect(result.state).toMatchObject({
      localDoc: result.decision.document,
      localDirty: true,
      baseRevision: 3,
      serverDoc: server,
    });
  });
});

describe("ink that could not be serialized", () => {
  it("is never replaced by the server copy", () => {
    const result = onServerLoaded(state({ localDoc: null, localDirty: true, baseRevision: 890 }), {
      document: doc([1], [2]),
      revision: 890,
    });
    expect(result.decision).toEqual({ kind: "keep" });
    expect(result.state.localDirty).toBe(true);
    expect(result.state.blockedRevision).toBe(890);
  });
});

describe("local edits and saves", () => {
  it("marks a changed sheet dirty and ignores an unchanged one", () => {
    const before = state({ localDoc: doc([1]) });
    expect(onLocalEdit(before, doc([1]))).toBe(before);
    expect(onLocalEdit(before, doc([1, 2]))).toMatchObject({ localDirty: true });
  });

  it("clears dirty on save unless the sheet changed while the save was in flight", () => {
    const pushed = doc([1]);
    const saved = onSaveOk(state({ localDoc: pushed, localDirty: true, baseRevision: 1 }), {
      revision: 2,
      pushed,
    });
    expect(saved).toEqual({
      localDoc: pushed,
      localDirty: false,
      baseRevision: 2,
      serverDoc: pushed,
    });

    const later = onSaveOk(state({ localDoc: doc([1, 2]), localDirty: true, baseRevision: 1 }), {
      revision: 2,
      pushed,
    });
    expect(later).toMatchObject({ localDirty: true, baseRevision: 2, serverDoc: pushed });
  });

  it("reloads on a conflict, and the reload merges both devices' ink", () => {
    const before = state({ localDoc: doc([1]), localDirty: true, baseRevision: 1 });
    const reloaded = onServerLoaded(before, { document: doc([5]), revision: 2 });
    expect(reloaded.decision.kind).toBe("merge");
    if (reloaded.decision.kind === "merge")
      expect(pageXs(reloaded.decision.document)).toEqual([[1], [5]]);
    expect(shouldPush(reloaded.state, 0, null)).toEqual({ kind: "now" });
  });
});

describe("a viewer never saves over the writer's sheet", () => {
  const onPage = (serialized: string, current: number) =>
    serializeSheet({ ...parseSheet(serialized)!, current })!;

  it("stores a page turn without marking the sheet for a save", () => {
    const viewer = state({ localDoc: doc([1], [2]), baseRevision: 3, serverDoc: doc([1], [2]) });
    const turned = onViewChange(viewer, onPage(doc([1], [2]), 1));
    expect(turned).toMatchObject({ localDirty: false, localDoc: onPage(doc([1], [2]), 1) });
    expect(shouldPush(turned, 0, null, true)).toEqual({ kind: "idle" });
  });

  it("keeps a turn made after this device drew with that unsaved ink", () => {
    const writer = state({ localDoc: doc([1, 5]), localDirty: true, baseRevision: 3 });
    expect(onViewChange(writer, onPage(doc([1, 5], []), 1))).toMatchObject({ localDirty: true });
  });

  it("adopts the writer's new ink over a page turn, and keeps the turn when nothing is new", () => {
    const viewer = onViewChange(
      state({ localDoc: doc([1], [2]), baseRevision: 3, serverDoc: doc([1], [2]) }),
      onPage(doc([1], [2]), 1),
    );
    expect(onServerLoaded(viewer, { document: doc([1], [2]), revision: 3 }).decision).toEqual({
      kind: "keep",
    });
    const fresh = onServerLoaded(viewer, { document: doc([1, 7], [2]), revision: 4 });
    expect(fresh.decision).toEqual({ kind: "adopt", document: doc([1, 7], [2]) });
    expect(fresh.state.localDirty).toBe(false);
  });
});

describe("shouldPush", () => {
  const dirty = state({ localDoc: doc([1]), localDirty: true });

  it("waits out the interval while dirty and flushes immediately when asked", () => {
    expect(shouldPush(state({ localDoc: doc([1]) }), 10_000, 0)).toEqual({ kind: "idle" });
    expect(shouldPush(dirty, 10_000, null)).toEqual({ kind: "now" });
    expect(shouldPush(dirty, 1_000, 0)).toEqual({
      kind: "wait",
      ms: NOTE_SHEET_PUSH_INTERVAL_MS - 1_000,
    });
    expect(shouldPush(dirty, NOTE_SHEET_PUSH_INTERVAL_MS, 0)).toEqual({ kind: "now" });
    expect(shouldPush(dirty, 1_000, 0, true)).toEqual({ kind: "now" });
  });

  it("never pushes a sheet too large to serialize", () => {
    expect(shouldPush(state({ localDirty: true }), 10_000, null, true)).toEqual({ kind: "idle" });
  });
});

describe("mergeSheets", () => {
  it("skips pages the local sheet already has, blank pages, and repeats", () => {
    const merged = mergeSheets(null, doc([1], [2]), doc([2], [], [3], [3], [1]));
    expect(pageXs(merged!)).toEqual([[1], [2], [3]]);
  });

  it("keeps an agent page that has only text, and dedupes identical text pages", () => {
    const merged = mergeSheets(null, doc([1]), textDoc("Step 1", "Step 1", "Step 2"));
    const pages = parseSheet(merged!)!.pages;
    expect(
      pages.map((page) => page.items.map((item) => item.kind === "text" && item.text)),
    ).toEqual([[], ["Step 1"], ["Step 2"]]);
    expect(mergeSheets(null, textDoc("Step 1"), textDoc("Step 1"))).toBe(textDoc("Step 1"));
  });

  it("returns the local sheet unchanged when the other side adds nothing", () => {
    const local = doc([1]);
    expect(mergeSheets(null, local, doc([1], []))).toBe(local);
  });

  it("refuses a merge past the page limit instead of writing an unreadable sheet", () => {
    const many = Array.from({ length: 150 }, (_, index) => [index]);
    const others = Array.from({ length: 60 }, (_, index) => [1000 + index]);
    expect(mergeSheets(null, doc(...many), doc(...others))).toBeNull();
  });
});

describe("two devices on one sheet", () => {
  const pageXsOf = (serialized: string | null) => pageXs(serialized!);

  it("merges ink both devices drew on the same page into that page, without a duplicate", () => {
    const base = doc([1, 2], [3]);
    const mac = state({ localDoc: doc([1, 2, 4], [3]), localDirty: true, baseRevision: 1 });
    const result = onServerLoaded(
      { ...mac, serverDoc: base },
      { document: doc([1, 2, 5], [3]), revision: 2 },
    );
    expect(pageXsOf(result.state.localDoc)).toEqual([[1, 2, 4, 5], [3]]);
  });

  it("matches pages by shared ink even with no earlier copy to compare against", () => {
    const merged = mergeSheets(null, doc([1, 2, 4], [3]), doc([1, 2, 5], [3], [6]));
    expect(pageXsOf(merged)).toEqual([[1, 2, 4, 5], [3], [6]]);
  });

  it("carries erasing and page deletes from either side, but never drops a page someone edited", () => {
    const base = doc([1, 2], [3], [7], [8]);
    // Mac erased stroke 2 and deleted page [7]; the iPad deleted page [8] and wrote on page [3].
    const local = doc([1], [3], [8]);
    const server = doc([1, 2], [3, 9], [7]);
    expect(pageXsOf(mergeSheets(base, local, server))).toEqual([[1], [3, 9]]);
    // A page one side deleted while the other wrote on it survives.
    expect(
      pageXsOf(mergeSheets(base, doc([1, 2], [3], [8]), doc([1, 2], [3], [7, 10], [8]))),
    ).toEqual([[1, 2], [3], [8], [7, 10]]);
  });

  it("never lets a merge too large to store overwrite the other device's pages", () => {
    const many = Array.from({ length: 150 }, (_, index) => [index]);
    const others = Array.from({ length: 60 }, (_, index) => [1000 + index]);
    const result = onServerLoaded(
      state({ localDoc: doc(...many), localDirty: true, baseRevision: 1 }),
      { document: doc(...others), revision: 3 },
    );
    expect(result.state.baseRevision).toBe(1);
    expect(shouldPush(result.state, 10_000, null, true)).toEqual({ kind: "idle" });
    // An edit retries; the retry still merges against the real base and keeps the server's pages.
    const edited = onLocalEdit(result.state, doc(...many.slice(0, 100)));
    expect(edited.serverDoc).toBeNull();
    const retried = onServerLoaded(edited, { document: doc(...others), revision: 3 });
    expect(pageXs(retried.state.localDoc!)).toHaveLength(160);
  });

  it("keeps every stroke exactly once through interleaved saves from two devices", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const server = { revision: 1, document: doc([0]) };
    const devices = [0, 1].map(() => onServerLoaded(initialSyncState(null, null), server).state);
    const drawn: number[] = [0];
    let nextStroke = 1;
    const sync = (index: number) => {
      let device = devices[index]!;
      for (let attempt = 0; attempt < 3 && device.localDirty; attempt++) {
        if (device.baseRevision === server.revision) {
          server.revision += 1;
          server.document = device.localDoc!;
          device = onSaveOk(device, { revision: server.revision, pushed: device.localDoc! });
        } else {
          device = onServerLoaded(device, server).state;
        }
      }
      if (!device.localDirty) device = onServerLoaded(device, server).state;
      devices[index] = device;
    };
    for (let round = 0; round < 200; round++) {
      const index = random(2);
      const sheet = parseSheet(devices[index]!.localDoc)!;
      const stroke_ = stroke(nextStroke * 10);
      drawn.push(nextStroke * 10);
      nextStroke += 1;
      const pageIndex = random(sheet.pages.length + 1);
      const pages =
        pageIndex === sheet.pages.length
          ? [...sheet.pages, pageOf([stroke_])]
          : sheet.pages.map((page, at) =>
              at === pageIndex ? { ...page, strokes: [...page.strokes, stroke_] } : page,
            );
      devices[index] = onLocalEdit(devices[index]!, serializeSheet({ ...sheet, pages })!);
      if (random(3) === 0) sync(random(2));
    }
    sync(0);
    sync(1);
    sync(0);
    const final = pageXsOf(server.document).flat();
    expect([...final].sort((a, b) => a - b)).toEqual(
      drawn.map((x) => (x === 0 ? 0 : x)).sort((a, b) => a - b),
    );
    expect(devices.map((device) => device.localDoc)).toEqual([server.document, server.document]);
  });
});

describe("helpers", () => {
  it("parses only well-formed sync metadata", () => {
    expect(parseSyncMeta('{"baseRevision":3,"dirty":true}')).toEqual({
      baseRevision: 3,
      dirty: true,
      erased: [],
    });
    expect(parseSyncMeta('{"baseRevision":3,"dirty":true,"erased":["a1",7]}')).toEqual({
      baseRevision: 3,
      dirty: true,
      erased: ["a1"],
    });
    expect(parseSyncMeta('{"baseRevision":-1,"dirty":true}')).toBeNull();
    expect(parseSyncMeta("nope")).toBeNull();
  });

  it("base64-encodes arrays larger than the argument limit", () => {
    const bytes = new Uint8Array(300_000).map((_, index) => index % 256);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
