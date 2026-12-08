import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { emptySheet, type NoteSheet, pageOf, parseSheet, serializeSheet } from "./NoteSheet.logic";

const { commands, server } = vi.hoisted(() => ({
  commands: { get: { name: "get" }, save: { name: "save" }, recent: () => ({}) },
  server: {
    document: null as string | null,
    revision: 0,
    gets: 0,
    saves: [] as Array<{ document: string; baseRevision: number }>,
    /** Holds each save until the test lets it answer. */
    hold: null as Promise<void> | null,
  },
}));
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/noteSheets", () => ({
  noteSheetGet: commands.get,
  noteSheetSave: commands.save,
  noteSheetRecent: commands.recent,
  noteSheetGetLiveSnapshot: {},
  noteSheetKeepCopy: {},
  noteSheetPutLiveSnapshot: {},
  noteSheetSavePdf: {},
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: () => null,
  runAtomCommand: async (
    _registry: unknown,
    command: unknown,
    args: { input: { document: string; baseRevision: number } },
  ) => {
    if (command === commands.get) {
      server.gets += 1;
      return { _tag: "Success", value: { document: server.document, revision: server.revision } };
    }
    server.saves.push({ document: args.input.document, baseRevision: args.input.baseRevision });
    if (server.hold) await server.hold;
    server.document = args.input.document;
    server.revision += 1;
    return { _tag: "Success", value: { revision: server.revision } };
  },
}));

const { createSyncEngine } = await import("./useNoteSheetSync");

const stroke = (x: number) => ({
  tool: "pen" as const,
  color: "#111827",
  width: 4,
  points: [
    { x, y: 10, p: 0.5 },
    { x: x + 5, y: 20, p: 0.5 },
  ],
});
const doc = (...xs: number[]): string => {
  const sheet: NoteSheet = { ...emptySheet(), pages: [pageOf(xs.map(stroke))] };
  return serializeSheet(sheet)!;
};

function setup() {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    },
  });
  server.gets = 0;
  server.saves = [];
  server.hold = null;
  let pending: string | undefined;
  const replaced: string[] = [];
  let loaded!: () => void;
  const firstLoad = new Promise<void>((resolve) => (loaded = resolve));
  // The device's own copy of ink the server has not confirmed (IndexedDB in the app).
  const device = { unsaved: null as string | null, unreadable: false };
  const start = (initialDoc: string) =>
    createSyncEngine({
      registry: {} as never,
      threadRef: {
        environmentId: EnvironmentId.make("environment-1"),
        threadId: ThreadId.make("thread-1"),
      },
      threadKey: "environment-1:thread-1",
      initialDoc,
      onRemoteDocument: (document) => void replaced.push(document),
      onStatus: () => {},
      takePendingDocument: () => {
        const taken = pending;
        pending = undefined;
        return taken;
      },
      onFirstLoad: loaded,
      gestureActive: () => false,
      takeErased: () => [],
      canWrite: true,
      unsaved: {
        read: async () => {
          if (device.unreadable) throw new Error("IndexedDB unavailable");
          return device.unsaved;
        },
        write: (document) => void (device.unsaved = document),
      },
    });
  return {
    start,
    device,
    firstLoad,
    replaced,
    draw: (document: string) => void (pending = document),
  };
}

describe("note sheet sync", () => {
  it("Check saves the ink just drawn and never reloads or replaces the sheet", async () => {
    const t = setup();
    server.document = doc(1, 2);
    server.revision = 5;
    const engine = t.start(doc(1, 2));
    engine.reload();
    await t.firstLoad;
    // Another copy of the sheet was stored meanwhile, e.g. an older version restored.
    server.document = doc(1);
    server.revision = 6;

    t.draw(doc(1, 2, 3));
    await engine.save();

    expect(t.replaced).toEqual([]);
    expect(server.gets).toBe(1);
    expect(server.saves.map((save) => save.document)).toEqual([doc(1, 2, 3)]);
    engine.dispose();
  });

  it("Check during a save in flight sends the newer ink as soon as that save answers", async () => {
    const t = setup();
    server.document = doc(1);
    server.revision = 1;
    const engine = t.start(doc(1));
    engine.reload();
    await t.firstLoad;
    let release!: () => void;
    server.hold = new Promise<void>((resolve) => (release = resolve));
    t.draw(doc(1, 2));
    const first = engine.save();
    t.draw(doc(1, 2, 3));
    await engine.save();
    server.hold = null;
    release();
    await first;

    expect(t.replaced).toEqual([]);
    expect(server.saves.map((save) => save.document)).toEqual([doc(1, 2), doc(1, 2, 3)]);
    engine.dispose();
  });

  it("saves every document the iPad hands over, back to back", async () => {
    const t = setup();
    server.document = doc(1);
    server.revision = 1;
    const engine = t.start(doc(1));
    engine.reload();
    await t.firstLoad;
    engine.edit(doc(1, 2));
    await engine.save();
    engine.edit(doc(1, 2, 3));
    await engine.save();

    expect(server.saves.map((save) => save.document)).toEqual([doc(1, 2), doc(1, 2, 3)]);
    engine.dispose();
  });

  it("ink only on the device survives a reload and is cleared only once the server has it", async () => {
    const t = setup();
    // The tab reloaded: storage still has an old sheet, the device copy has the newer ink.
    server.document = doc(1);
    server.revision = 890;
    t.device.unsaved = doc(1, 2, 3);
    let release!: () => void;
    server.hold = new Promise<void>((resolve) => (release = resolve));
    const engine = t.start(doc(1));
    engine.reload();
    await t.firstLoad;
    await vi.waitFor(() => expect(server.saves).toHaveLength(1));

    const xs = (document: string) =>
      parseSheet(document)!.pages.flatMap((page) => page.strokes.map((s) => s.points[0]!.x));
    expect(xs(server.saves[0]!.document)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(t.replaced.map(xs)).toContainEqual(expect.arrayContaining([1, 2, 3]));
    engine.edit(doc(1, 2, 3, 4));
    expect(t.device.unsaved).toBe(doc(1, 2, 3, 4));

    release();
    await engine.save();
    await vi.waitFor(() => expect(t.device.unsaved).toBeNull());
    expect(server.document).toBe(doc(1, 2, 3, 4));
    engine.dispose();
  });

  it("a device copy that can't be read is never overwritten", async () => {
    const t = setup();
    server.document = doc(1);
    server.revision = 1;
    t.device.unsaved = doc(1, 2, 3);
    t.device.unreadable = true;
    const engine = t.start(doc(1));
    engine.reload();
    await t.firstLoad;
    engine.edit(doc(1, 5));
    await engine.save();

    expect(server.document).toBe(doc(1, 5));
    expect(t.device.unsaved).toBe(doc(1, 2, 3));
    engine.dispose();
  });

  it("a save that never answers is retried, so ink still reaches the server", async () => {
    vi.useFakeTimers();
    const t = setup();
    server.document = doc(1);
    server.revision = 1;
    const engine = t.start(doc(1));
    engine.reload();
    await t.firstLoad;
    // Lost with a dropped socket: this save's answer never comes.
    server.hold = new Promise<void>(() => {});
    engine.edit(doc(1, 2));
    server.hold = null;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(server.document).toBe(doc(1, 2));
    expect(t.replaced).toEqual([]);
    engine.dispose();
    vi.useRealTimers();
  });
});
