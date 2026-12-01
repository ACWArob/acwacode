import { describe, expect, it } from "vite-plus/test";

import { emptySheet, type NoteSheet, pageOf, parseSheet, serializeSheet } from "./NoteSheet.logic";
import {
  bytesToBase64,
  initialSyncState,
  landOnServerPage,
  mergeConflictCopy,
  NOTE_SHEET_PUSH_INTERVAL_MS,
  type NoteSheetSyncState,
  onLocalEdit,
  onSaveConflict,
  onSaveOk,
  onServerLoaded,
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

describe("landOnServerPage", () => {
  it("opens a merge on the page the server marked current", () => {
    const local = doc([1], [2]);
    const server = serializeSheet({ ...parseSheet(doc([1], [8], [9]))!, current: 2 })!;
    const loaded = onServerLoaded(state({ localDoc: local, localDirty: true, baseRevision: 1 }), {
      document: server,
      revision: 3,
    });
    const landed = landOnServerPage(loaded);
    expect(landed.decision.kind).toBe("merge");
    if (landed.decision.kind !== "merge") return;
    expect(pageXs(landed.decision.document)).toEqual([[1], [2], [8], [9]]);
    expect(parseSheet(landed.decision.document)!.current).toBe(3);
    expect(landed.state.localDoc).toBe(landed.decision.document);
  });

  it("leaves adopt and keep decisions alone", () => {
    const adopted = onServerLoaded(state({ localDoc: doc([1]) }), {
      document: doc([2]),
      revision: 2,
    });
    expect(landOnServerPage(adopted)).toBe(adopted);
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
    const conflict = onSaveConflict(before, 2);
    expect(conflict).toEqual({ state: before, reload: true });
    const reloaded = onServerLoaded(conflict.state, { document: doc([5]), revision: 2 });
    expect(reloaded.decision.kind).toBe("merge");
    if (reloaded.decision.kind === "merge")
      expect(pageXs(reloaded.decision.document)).toEqual([[1], [5]]);
    expect(shouldPush(reloaded.state, 0, null)).toEqual({ kind: "now" });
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

describe("mergeConflictCopy", () => {
  it("skips pages the local sheet already has, blank pages, and repeats", () => {
    const merged = mergeConflictCopy(doc([1], [2]), doc([2], [], [3], [3], [1]));
    expect(pageXs(merged!)).toEqual([[1], [2], [3]]);
  });

  it("keeps an agent page that has only text, and dedupes identical text pages", () => {
    const merged = mergeConflictCopy(doc([1]), textDoc("Step 1", "Step 1", "Step 2"));
    const pages = parseSheet(merged!)!.pages;
    expect(
      pages.map((page) => page.items.map((item) => item.kind === "text" && item.text)),
    ).toEqual([[], ["Step 1"], ["Step 2"]]);
    expect(mergeConflictCopy(textDoc("Step 1"), textDoc("Step 1"))).toBe(textDoc("Step 1"));
  });

  it("returns the local sheet unchanged when the other side adds nothing", () => {
    const local = doc([1]);
    expect(mergeConflictCopy(local, doc([1], []))).toBe(local);
  });

  it("refuses a merge past the page limit instead of writing an unreadable sheet", () => {
    const many = Array.from({ length: 150 }, (_, index) => [index]);
    const others = Array.from({ length: 60 }, (_, index) => [1000 + index]);
    expect(mergeConflictCopy(doc(...many), doc(...others))).toBeNull();
  });
});

describe("helpers", () => {
  it("parses only well-formed sync metadata", () => {
    expect(parseSyncMeta('{"baseRevision":3,"dirty":true}')).toEqual({
      baseRevision: 3,
      dirty: true,
    });
    expect(parseSyncMeta('{"baseRevision":-1,"dirty":true}')).toBeNull();
    expect(parseSyncMeta("nope")).toBeNull();
  });

  it("base64-encodes arrays larger than the argument limit", () => {
    const bytes = new Uint8Array(300_000).map((_, index) => index % 256);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
