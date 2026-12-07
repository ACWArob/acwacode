import {
  NOTE_SHEET_DOCUMENT_MAX_BYTES,
  NOTE_SHEET_HISTORY_LIMIT,
  NOTE_SHEET_PDF_MAX_BYTES,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { noteInkHash, noteItemTombstone } from "@t3tools/shared/noteInk";
import { composeNotePage, type NotePageJson } from "@t3tools/shared/noteSheetCompose";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as NoteSheets from "./NoteSheets.ts";
import * as RemoteUiCommands from "./RemoteUiCommands.ts";

const WORKTREE_THREAD = ThreadId.make("thread-worktree");
const IPAD = { sessionId: "ipad", deviceType: "tablet" };
const MAC = { sessionId: "mac", deviceType: "desktop" };
const PROJECT_THREAD = ThreadId.make("thread-project");
const PROJECT_ROOT = "/projects/course";
const WORKTREE_ROOT = "/worktrees/course-thread";
const ESCAPING_NAME = "linked";

const PDF_BYTES = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
const PDF_BASE64 = PDF_BYTES.toString("base64");

const setup = () => {
  const writes: Array<{ cwd: string; relativePath: string; contents: string | Uint8Array }> = [];
  const layer = NoteSheets.layer.pipe(
    Layer.provideMerge(RemoteUiCommands.layer),
    Layer.provide(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (threadId) =>
          Effect.succeed(
            threadId === WORKTREE_THREAD
              ? ({ projectId: ProjectId.make("project"), worktreePath: WORKTREE_ROOT } as never)
              : threadId === PROJECT_THREAD
                ? ({ projectId: ProjectId.make("project"), worktreePath: null } as never)
                : null,
          ),
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectService.ProjectService)({
        getById: () => Effect.succeedSome({ workspaceRoot: PROJECT_ROOT } as never),
      }),
    ),
    Layer.provide(
      Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({
        writeFile: (input) =>
          input.relativePath.startsWith(`notes/${ESCAPING_NAME}`)
            ? Effect.fail(
                new WorkspaceFileSystem.WorkspaceFilePathEscapeError({
                  workspaceRoot: input.cwd,
                  relativePath: input.relativePath,
                  resolvedWorkspaceRoot: input.cwd,
                  resolvedPath: "/elsewhere/linked.pdf",
                }),
              )
            : Effect.sync(() => {
                writes.push(input);
                return { relativePath: input.relativePath };
              }),
      }),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-note-sheets-test-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return { writes, layer };
};

const agentPages = (title: string, count = 1): NotePageJson[] =>
  Array.from({ length: count }, (_, index) => {
    const result = composeNotePage({
      title: `${title} ${index + 1}`,
      blocks: [{ type: "text", text: "Show that 2 + 2 = 4." }],
    });
    if (!result.ok) throw new Error(result.problem);
    return result.pages[0]!;
  });

const LEGACY_DOCUMENT = JSON.stringify({
  v: 1,
  current: 0,
  paper: "grid",
  pages: [[{ t: "p", c: "#111827", w: 2, d: [1, 2, 0.5, 3, 4, 0.5] }], []],
});

describe("NoteSheets", () => {
  it.effect("returns an empty sheet, then each saved revision", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toEqual({
        document: null,
        revision: 0,
        updatedAt: null,
      });

      const first = yield* sheets.save(
        {
          threadId: WORKTREE_THREAD,
          document: '{"pages":[1]}',
          baseRevision: 0,
        },
        IPAD,
      );
      expect(first.revision).toBe(1);
      const second = yield* sheets.save(
        {
          threadId: WORKTREE_THREAD,
          document: '{"pages":[1,2]}',
          baseRevision: 1,
        },
        IPAD,
      );
      expect(second.revision).toBe(2);

      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toEqual({
        document: '{"pages":[1,2]}',
        revision: 2,
        updatedAt: second.updatedAt,
      });
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD, sinceRevision: 2 })).toEqual({
        document: null,
        revision: 2,
        updatedAt: second.updatedAt,
        unchanged: true,
      });
      expect((yield* sheets.get({ threadId: WORKTREE_THREAD, sinceRevision: 1 })).document).toBe(
        '{"pages":[1,2]}',
      );
      expect((yield* sheets.get({ threadId: PROJECT_THREAD })).revision).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("lists saved sheets newest first without their documents", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      expect(yield* sheets.listRecent()).toEqual({ sheets: [] });

      const fileSystem = yield* FileSystem.FileSystem;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      for (const [threadId, seconds] of [
        [PROJECT_THREAD, 2_000],
        [WORKTREE_THREAD, 1_000],
      ] as const) {
        yield* sheets.save({ threadId, document: "ink", baseRevision: 0 }, IPAD);
        const file = `${stateDir}/note-sheets/${Buffer.from(threadId).toString("hex")}.json`;
        yield* fileSystem.utimes(file, seconds, seconds);
      }

      expect(yield* sheets.listRecent()).toEqual({
        sheets: [
          { threadId: PROJECT_THREAD, updatedAt: "1970-01-01T00:33:20.000Z" },
          { threadId: WORKTREE_THREAD, updatedAt: "1970-01-01T00:16:40.000Z" },
        ],
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps only the latest live snapshot, aged by the server clock", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      expect(yield* sheets.getLiveSnapshot({ threadId: WORKTREE_THREAD })).toEqual({
        snapshot: null,
      });
      yield* sheets.putLiveSnapshot(
        {
          threadId: WORKTREE_THREAD,
          pageIndex: 0,
          device: "iPad",
          pngBase64: "old",
        },
        IPAD,
      );
      yield* sheets.putLiveSnapshot(
        {
          threadId: WORKTREE_THREAD,
          pageIndex: 3,
          device: "iPad",
          pngBase64: "new",
        },
        IPAD,
      );
      yield* TestClock.adjust("3 seconds");
      expect(yield* sheets.getLiveSnapshot({ threadId: WORKTREE_THREAD })).toEqual({
        snapshot: { pageIndex: 3, device: "iPad", pngBase64: "new", ageMs: 3_000 },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a never-overwritten copy on check and on each page turn, for 7 days", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const fileSystem = yield* FileSystem.FileSystem;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const threadId = WORKTREE_THREAD;
      const dir = `${stateDir}/note-sheet-copies/${Buffer.from(threadId).toString("hex")}`;
      const stroke = (n: number) => ({ t: "p", c: "#000", w: 3, d: [n, n, 0.5] });
      const sheet = (pages: ReadonlyArray<unknown>) =>
        JSON.stringify({ v: 1, current: 0, paper: "lined", pages });
      expect(yield* sheets.keepCopy({ threadId, reason: "check" })).toEqual({ copyId: null });

      yield* sheets.save(
        { threadId, document: sheet([[stroke(1), stroke(2)]]), baseRevision: 0 },
        IPAD,
      );
      yield* sheets.putLiveSnapshot(
        { threadId, pageIndex: 0, device: "iPad", pngBase64: "AAAA" },
        IPAD,
      );
      const first = yield* sheets.keepCopy({ threadId, reason: "check" });
      const second = yield* sheets.keepCopy({ threadId, reason: "check" });
      expect(first.copyId).not.toBeNull();
      expect(second.copyId).not.toBe(first.copyId);
      // A page turn keeps a copy carrying the page just left.
      yield* sheets.putLiveSnapshot(
        { threadId, pageIndex: 1, device: "iPad", pngBase64: "BBBB" },
        IPAD,
      );
      yield* sheets.putLiveSnapshot(
        { threadId, pageIndex: 1, device: "iPad", pngBase64: "CCCC" },
        IPAD,
      );
      const names = (yield* fileSystem.readDirectory(dir)).toSorted();
      expect(names.filter((name) => name.endsWith(".json"))).toHaveLength(3);
      const pageCopy = names.find((name) => name.endsWith("-page.png"));
      expect(pageCopy).toBeDefined();
      expect(Buffer.from(yield* fileSystem.readFile(`${dir}/${pageCopy}`)).toString("base64")).toBe(
        "AAAA",
      );

      // Restoring a copy brings erased ink back and keeps ink drawn since.
      yield* sheets.save(
        { threadId, document: sheet([[stroke(1), stroke(3)]]), baseRevision: 1 },
        IPAD,
      );
      yield* sheets.restoreCopy({ threadId, copyId: first.copyId! }, IPAD);
      expect(JSON.parse((yield* sheets.get({ threadId })).document ?? "{}").pages).toEqual([
        [stroke(1), stroke(3), stroke(2)],
      ]);

      yield* TestClock.adjust("8 days");
      yield* sheets.keepCopy({ threadId, reason: "check" });
      expect(
        (yield* fileSystem.readDirectory(dir)).filter((n) => n.endsWith(".json")),
      ).toHaveLength(1);
      const gone = yield* sheets
        .restoreCopy({ threadId, copyId: first.copyId! }, IPAD)
        .pipe(Effect.flip);
      expect(gone._tag).toBe("NoteSheetCopyNotFoundError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("only the tablet writes: the Mac can't save, restore or send the live page", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const threadId = WORKTREE_THREAD;
      yield* sheets.save({ threadId, document: '{"pages":[1]}', baseRevision: 0 }, IPAD);
      const refusals = [
        yield* sheets
          .save({ threadId, document: '{"pages":[]}', baseRevision: 1 }, MAC)
          .pipe(Effect.flip),
        yield* sheets.restore({ threadId, revision: 1 }, MAC).pipe(Effect.flip),
        yield* sheets.restoreCopy({ threadId, copyId: "1-check" }, MAC).pipe(Effect.flip),
      ];
      expect(refusals.map((error) => error._tag)).toEqual([
        "NoteSheetReadOnlyDeviceError",
        "NoteSheetReadOnlyDeviceError",
        "NoteSheetReadOnlyDeviceError",
      ]);
      yield* sheets.putLiveSnapshot(
        { threadId, pageIndex: 0, device: "Mac", pngBase64: "AAAA" },
        { ...MAC, deviceType: "unknown" },
      );
      expect(yield* sheets.getLiveSnapshot({ threadId })).toEqual({ snapshot: null });
      expect(yield* sheets.get({ threadId })).toMatchObject({
        document: '{"pages":[1]}',
        revision: 1,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a save from a stale revision and keeps the stored sheet", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      yield* sheets.save({ threadId: WORKTREE_THREAD, document: "phone", baseRevision: 0 }, IPAD);
      const conflict = yield* sheets
        .save({ threadId: WORKTREE_THREAD, document: "laptop", baseRevision: 0 }, IPAD)
        .pipe(Effect.flip);
      expect(conflict._tag).toBe("NoteSheetConflictError");
      expect(conflict).toMatchObject({ currentRevision: 1 });
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toMatchObject({
        document: "phone",
        revision: 1,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("restoring an older version never drops newer ink (rev 846 155 strokes -> 133)", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const threadId = WORKTREE_THREAD;
      const stroke = (n: number) => ({ t: "p", c: "#000", w: 3, d: [n, n, 0.5] });
      const range = (from: number, to: number) =>
        Array.from({ length: to - from }, (_, i) => stroke(from + i));
      const sheet = (pages: ReadonlyArray<unknown>) =>
        JSON.stringify({ v: 1, current: 0, paper: "lined", pages });
      const strokesOn = (document: string | null, page: number) =>
        (JSON.parse(document ?? "{}") as { pages: Array<Array<unknown>> }).pages[page];
      // Rev 1 is the older copy: 133 strokes. Rev 2 erased 13 of them and added 35: 155 strokes.
      const older = range(0, 133);
      const newer = [...range(13, 133), ...range(200, 235)];
      yield* sheets.save({ threadId, document: sheet([older]), baseRevision: 0 }, IPAD);
      yield* sheets.save({ threadId, document: sheet([newer]), baseRevision: 1 }, IPAD);
      // A stale device still holding the 133-stroke copy cannot save over the 155.
      const stale = yield* sheets
        .save({ threadId, document: sheet([older]), baseRevision: 1 }, IPAD)
        .pipe(Effect.flip);
      expect(stale._tag).toBe("NoteSheetConflictError");

      yield* sheets.restore({ threadId, revision: 1 }, IPAD);
      const page = strokesOn((yield* sheets.get({ threadId })).document, 0);
      expect(page).toEqual(expect.arrayContaining(newer));
      expect(page).toHaveLength(133 + 35);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a save that names its erasures can never drop other stored ink (155 -> 133)", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const threadId = WORKTREE_THREAD;
      const stroke = (n: number) => ({ t: "p", c: "#000000", w: 3, d: [n, n, 0.5] });
      const range = (from: number, to: number) =>
        Array.from({ length: to - from }, (_, i) => stroke(from + i));
      const sheet = (pages: ReadonlyArray<unknown>) =>
        JSON.stringify({ v: 1, current: 0, paper: "lined", pages });
      const pagesOf = (document: string | null) =>
        (JSON.parse(document ?? "{}") as { pages: Array<Array<unknown>> }).pages;
      const older = range(0, 133);
      const newer = [...range(13, 133), ...range(200, 235)];
      yield* sheets.save({ threadId, document: sheet([older]), baseRevision: 0 }, IPAD);
      yield* sheets.save({ threadId, document: sheet([newer]), baseRevision: 1 }, IPAD);

      // A device whose copy went stale saves the 133-stroke page on the current revision.
      const stale = yield* sheets.save(
        {
          threadId,
          document: sheet([older]),
          baseRevision: 2,
          erased: [],
        },
        IPAD,
      );
      expect(stale.keptEntries).toBe(35);
      const page = pagesOf((yield* sheets.get({ threadId })).document)[0];
      expect(page).toEqual(expect.arrayContaining(newer));
      expect(page).toHaveLength(168);

      // Erasing works when named, and a deleted page stays deleted only when its ink is named.
      const erasedOne = yield* sheets.save(
        {
          threadId,
          document: sheet([range(1, 133).concat(range(200, 235)), [stroke(900)]]),
          baseRevision: 3,
          erased: [noteInkHash(stroke(0))],
        },
        IPAD,
      );
      expect(erasedOne.keptEntries).toBeUndefined();
      expect(pagesOf((yield* sheets.get({ threadId })).document)[0]).toHaveLength(167);
      const dropped = yield* sheets.save(
        {
          threadId,
          document: sheet([range(1, 133).concat(range(200, 235))]),
          baseRevision: 4,
          erased: [],
        },
        IPAD,
      );
      expect(dropped.keptEntries).toBe(1);
      expect(pagesOf((yield* sheets.get({ threadId })).document)[1]).toEqual([stroke(900)]);
      yield* sheets.save(
        {
          threadId,
          document: sheet([range(1, 133).concat(range(200, 235))]),
          baseRevision: 5,
          erased: [noteInkHash(stroke(900))],
        },
        IPAD,
      );
      expect(pagesOf((yield* sheets.get({ threadId })).document)).toHaveLength(1);

      // Ink the client writes back in its own form (coordinates to 0.1) is the same ink.
      const fine = { t: "p", c: "#000000", w: 3, d: [1.234, 5.678, 0.5] };
      const asClient = { t: "p", c: "#000000", w: 3, d: [1.2, 5.7, 0.5] };
      yield* sheets.save({ threadId, document: sheet([[fine]]), baseRevision: 6 }, IPAD);
      const rewritten = yield* sheets.save(
        {
          threadId,
          document: sheet([[asClient]]),
          baseRevision: 7,
          erased: [],
        },
        IPAD,
      );
      expect(rewritten.keptEntries).toBeUndefined();
      const text = {
        k: "t",
        id: "t1",
        x: 1,
        y: 1,
        w: 100,
        text: "hi",
        z: 16,
        c: "#000000",
        a: "m",
      };
      yield* sheets.save(
        { threadId, document: sheet([{ s: [], i: [text] }]), baseRevision: 8 },
        IPAD,
      );
      const moved = yield* sheets.save(
        {
          threadId,
          document: sheet([{ s: [], i: [{ ...text, x: 50 }] }]),
          baseRevision: 9,
          erased: [],
        },
        IPAD,
      );
      expect(moved.keptEntries).toBeUndefined();
      const itemGone = yield* sheets.save(
        {
          threadId,
          document: sheet([[]]),
          baseRevision: 10,
          erased: [],
        },
        IPAD,
      );
      expect(itemGone.keptEntries).toBe(1);
      yield* sheets.save(
        {
          threadId,
          document: sheet([[]]),
          baseRevision: 11,
          erased: [noteItemTombstone("t1")],
        },
        IPAD,
      );
      expect(pagesOf((yield* sheets.get({ threadId })).document)).toEqual([[]]);

      // A client without erasure names saves as before.
      yield* sheets.save({ threadId, document: sheet([[stroke(1)]]), baseRevision: 12 }, IPAD);
      expect(pagesOf((yield* sheets.get({ threadId })).document)).toEqual([[stroke(1)]]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("restoring brings deleted pages back after the current ones", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const threadId = WORKTREE_THREAD;
      const stroke = (n: number) => ({ t: "p", c: "#000", w: 3, d: [n, n, 0.5] });
      const sheet = (pages: ReadonlyArray<unknown>) =>
        JSON.stringify({ v: 1, current: 0, paper: "lined", pages });
      yield* sheets.save(
        {
          threadId,
          document: sheet([[stroke(1)], [stroke(2)], [stroke(3)]]),
          baseRevision: 0,
        },
        IPAD,
      );
      // Pages 2 and 3 deleted, then a new page written in the second slot.
      yield* sheets.save(
        {
          threadId,
          document: sheet([[stroke(1)], [stroke(9)]]),
          baseRevision: 1,
        },
        IPAD,
      );
      yield* sheets.restore({ threadId, revision: 1 }, IPAD);
      expect(JSON.parse((yield* sheets.get({ threadId })).document ?? "{}").pages).toEqual([
        [stroke(1)],
        [stroke(9)],
        [stroke(2)],
        [stroke(3)],
      ]);
      // Page 1 deleted: pages already on the sheet are not duplicated.
      yield* sheets.save(
        {
          threadId,
          document: sheet([[stroke(9)], [stroke(2)]]),
          baseRevision: 3,
        },
        IPAD,
      );
      yield* sheets.restore({ threadId, revision: 3 }, IPAD);
      expect(JSON.parse((yield* sheets.get({ threadId })).document ?? "{}").pages).toEqual([
        [stroke(9)],
        [stroke(2)],
        [stroke(1)],
        [stroke(3)],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps every version for 48 hours, then only the newest ones", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const threadId = WORKTREE_THREAD;
      const saves = NOTE_SHEET_HISTORY_LIMIT + 10;
      for (let revision = 0; revision < saves; revision++) {
        yield* sheets.save(
          {
            threadId,
            document: `{"pages":[${revision}]}`,
            baseRevision: revision,
          },
          IPAD,
        );
      }
      expect((yield* sheets.listHistory({ threadId })).versions).toHaveLength(saves - 1);
      yield* TestClock.adjust("49 hours");
      yield* sheets.save({ threadId, document: `{"pages":[]}`, baseRevision: saves }, IPAD);
      expect((yield* sheets.listHistory({ threadId })).versions).toHaveLength(
        NOTE_SHEET_HISTORY_LIMIT,
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "keeps earlier versions, always before a save that drops pages, and restores one",
    () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const sheets = yield* NoteSheets.NoteSheets;
        const threadId = WORKTREE_THREAD;
        const pages = (...ids: number[]) => JSON.stringify({ pages: ids });
        yield* sheets.save({ threadId, document: pages(1, 2, 3), baseRevision: 0 }, IPAD);
        yield* sheets.save({ threadId, document: pages(1, 2, 3, 4), baseRevision: 1 }, IPAD);
        yield* sheets.save({ threadId, document: pages(1, 2, 3, 4, 5), baseRevision: 2 }, IPAD);
        // A device overwrote the sheet with fewer pages.
        yield* sheets.save({ threadId, document: pages(9), baseRevision: 3 }, IPAD);
        const listed = yield* sheets.listHistory({ threadId });
        expect(listed.versions.map(({ revision, pageCount }) => [revision, pageCount])).toEqual([
          [3, 5],
          [2, 4],
          [1, 3],
        ]);

        const restored = yield* sheets.restore({ threadId, revision: 3 }, IPAD);
        expect(restored.revision).toBe(5);
        expect((yield* sheets.get({ threadId })).document).toBe(pages(1, 2, 3, 4, 5));
        expect((yield* sheets.listHistory({ threadId })).versions.map((v) => v.revision)).toEqual([
          4, 3, 2, 1,
        ]);
        const missing = yield* sheets.restore({ threadId, revision: 99 }, IPAD).pipe(Effect.flip);
        expect(missing._tag).toBe("NoteSheetVersionNotFoundError");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("refuses a document over the size cap without storing it", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const error = yield* sheets
        .save(
          {
            threadId: WORKTREE_THREAD,
            document: "x".repeat(NOTE_SHEET_DOCUMENT_MAX_BYTES + 1),
            baseRevision: 0,
          },
          IPAD,
        )
        .pipe(Effect.flip);
      expect(error._tag).toBe("NoteSheetTooLargeError");
      expect((yield* sheets.get({ threadId: WORKTREE_THREAD })).revision).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("writes the PDF under notes/ with a sanitised name in the thread's folder", () => {
    const { layer, writes } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      expect(
        yield* sheets.savePdf({
          threadId: WORKTREE_THREAD,
          fileName: "Lecture 3: Graphs?.PDF",
          pdfBase64: PDF_BASE64,
        }),
      ).toEqual({ path: "notes/Lecture 3- Graphs.pdf" });
      expect(
        yield* sheets.savePdf({ threadId: PROJECT_THREAD, fileName: "...", pdfBase64: PDF_BASE64 }),
      ).toEqual({ path: "notes/notes.pdf" });
      expect(writes.map(({ cwd, relativePath }) => ({ cwd, relativePath }))).toEqual([
        { cwd: WORKTREE_ROOT, relativePath: "notes/Lecture 3- Graphs.pdf" },
        { cwd: PROJECT_ROOT, relativePath: "notes/notes.pdf" },
      ]);
      expect(Buffer.from(writes[0]!.contents)).toEqual(PDF_BYTES);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses names that leave the notes folder", () => {
    const { layer, writes } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      for (const fileName of [
        "../escape.pdf",
        "sub/dir.pdf",
        "..\\escape.pdf",
        "..",
        ESCAPING_NAME,
      ]) {
        const error = yield* sheets
          .savePdf({ threadId: WORKTREE_THREAD, fileName, pdfBase64: PDF_BASE64 })
          .pipe(Effect.flip);
        expect(error._tag).toBe("NoteSheetPathRefusedError");
      }
      expect(writes).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses files that are not PDFs or are over the PDF cap", () => {
    const { layer, writes } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      for (const pdfBase64 of [Buffer.from("<html>").toString("base64"), "%PDF-not-base64"]) {
        const error = yield* sheets
          .savePdf({ threadId: WORKTREE_THREAD, fileName: "notes", pdfBase64 })
          .pipe(Effect.flip);
        expect(error._tag).toBe("NoteSheetInvalidPdfError");
      }
      const tooLarge = yield* sheets
        .savePdf({
          threadId: WORKTREE_THREAD,
          fileName: "notes",
          pdfBase64: "A".repeat(Math.ceil(((NOTE_SHEET_PDF_MAX_BYTES + 3) * 4) / 3)),
        })
        .pipe(Effect.flip);
      expect(tooLarge._tag).toBe("NoteSheetTooLargeError");
      const missingThread = yield* sheets
        .savePdf({ threadId: ThreadId.make("missing"), fileName: "notes", pdfBase64: PDF_BASE64 })
        .pipe(Effect.flip);
      expect(missingThread._tag).toBe("NoteSheetWorkspaceNotFoundError");
      expect(writes).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("appends agent pages to an empty sheet and focuses the first one", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      expect(
        yield* sheets.appendPages({
          threadId: WORKTREE_THREAD,
          pages: agentPages("Problem", 2),
          focus: true,
        }),
      ).toEqual({ firstPageIndex: 0, pageCount: 2, revision: 1 });
      const stored = JSON.parse(
        (yield* sheets.getAgentPages({ threadId: WORKTREE_THREAD })).document!,
      );
      expect(stored).toMatchObject({ v: 1, current: 0, paper: "lined" });
      expect(stored.pages.map((page: NotePageJson) => page.n)).toEqual(["Problem 1", "Problem 2"]);
      expect((yield* sheets.get({ threadId: WORKTREE_THREAD })).document).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("agent pages never touch the user's sheet, so a device's save never conflicts", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      yield* sheets.save(
        { threadId: WORKTREE_THREAD, document: LEGACY_DOCUMENT, baseRevision: 0 },
        IPAD,
      );
      const appended = yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("Exam"),
        focus: false,
      });
      expect(appended).toEqual({ firstPageIndex: 0, pageCount: 1, revision: 1 });
      yield* sheets.replacePage({
        threadId: WORKTREE_THREAD,
        pageIndex: 0,
        page: agentPages("B")[0]!,
      });
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toMatchObject({
        document: LEGACY_DOCUMENT,
        revision: 1,
      });
      // The iPad that loaded revision 1 saves straight over it.
      const saved = yield* sheets.save(
        {
          threadId: WORKTREE_THREAD,
          document: '{"pages":[1]}',
          baseRevision: 1,
        },
        IPAD,
      );
      expect(saved.revision).toBe(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rewrites an agent page in place", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("Old", 2),
        focus: false,
      });
      const [next] = agentPages("New");
      expect(
        yield* sheets.replacePage({ threadId: WORKTREE_THREAD, pageIndex: 0, page: next! }),
      ).toEqual({ revision: 2 });
      const stored = JSON.parse(
        (yield* sheets.getAgentPages({ threadId: WORKTREE_THREAD })).document!,
      );
      expect(stored.current).toBe(0);
      expect(stored.pages.map((page: NotePageJson) => page.n)).toEqual(["New 1", "Old 2"]);
      const error = yield* sheets
        .replacePage({ threadId: WORKTREE_THREAD, pageIndex: 2, page: next! })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "NoteSheetPageRangeError", pageCount: 2 });
    }).pipe(Effect.provide(layer));
  });

  it.effect("asks open sheets to turn to a page that exists, without changing the sheet", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const commands = yield* RemoteUiCommands.RemoteUiCommands;
      const ipad = yield* Stream.toPull(yield* commands.subscribe({ clientId: "ipad" }));
      yield* sheets.save(
        {
          threadId: WORKTREE_THREAD,
          document: '{"v":1,"current":0,"pages":[[],[],[]]}',
          baseRevision: 0,
        },
        IPAD,
      );
      expect(yield* sheets.showPage({ threadId: WORKTREE_THREAD, pageIndex: 2 })).toEqual({
        pageCount: 3,
      });
      const error = yield* sheets
        .showPage({ threadId: WORKTREE_THREAD, pageIndex: 3 })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "NoteSheetPageRangeError", pageCount: 3 });
      expect(
        (yield* ipad)
          .filter(({ command }) => command !== "sheet-saved")
          .map(({ command, pageIndex }) => ({ command, pageIndex })),
      ).toEqual([{ command: "go-to-page", pageIndex: 2 }]);
      expect((yield* sheets.get({ threadId: WORKTREE_THREAD })).revision).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("tells open sheets on other devices the revision every write lands at", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const commands = yield* RemoteUiCommands.RemoteUiCommands;
      const mac = yield* Stream.toPull(yield* commands.subscribe({ clientId: "mac" }));
      yield* sheets.save(
        { threadId: WORKTREE_THREAD, document: LEGACY_DOCUMENT, baseRevision: 0 },
        IPAD,
      );
      yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("P"),
        focus: false,
      });
      yield* sheets
        .save({ threadId: WORKTREE_THREAD, document: '{"pages":[2]}', baseRevision: 0 }, IPAD)
        .pipe(Effect.flip);
      // Ends the read without waiting on announcements that never come.
      yield* commands.publish({
        threadId: PROJECT_THREAD,
        command: "close-notes",
        originClientId: "test",
        issuedAt: 0,
      });
      const announced: Array<{ command: string; revision: number | undefined }> = [];
      let done = false;
      while (!done) {
        for (const { command, revision, threadId } of yield* mac) {
          if (threadId === PROJECT_THREAD) done = true;
          else announced.push({ command, revision });
        }
      }
      // Agent pages are not the sheet, so they announce nothing.
      expect(announced).toEqual([{ command: "sheet-saved", revision: 1 }]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("finds titles and typed text across sheets, with the page to jump to", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const typed = { k: "t", id: "mine", x: 0, y: 0, w: 200, text: "the Chain rule", z: 28 };
      const long = { ...typed, id: "long", text: `${"filler ".repeat(300)}zeta` };
      yield* sheets.save(
        {
          threadId: WORKTREE_THREAD,
          document: JSON.stringify({
            v: 1,
            current: 0,
            pages: [[], { s: [], i: [typed] }, { s: [], i: [long] }],
          }),
          baseRevision: 0,
        },
        IPAD,
      );
      yield* sheets.save(
        {
          threadId: PROJECT_THREAD,
          document: JSON.stringify({ v: 1, current: 0, pages: agentPages("Limits") }),
          baseRevision: 0,
        },
        IPAD,
      );
      expect(yield* sheets.search({ query: "rule chain" })).toEqual({
        hits: [{ threadId: WORKTREE_THREAD, pageIndex: 1, snippet: "the Chain rule" }],
        truncated: false,
      });
      expect((yield* sheets.search({ query: "limits" })).hits).toMatchObject([
        { threadId: PROJECT_THREAD, title: "Limits 1" },
      ]);
      // Deep in a long page.
      expect((yield* sheets.search({ query: "zeta" })).hits).toMatchObject([{ pageIndex: 2 }]);
      yield* sheets.save(
        {
          threadId: ThreadId.make("thread-gone"),
          document: JSON.stringify({ v: 1, current: 0, pages: [{ s: [], i: [typed] }] }),
          baseRevision: 0,
        },
        IPAD,
      );
      expect((yield* sheets.search({ query: "rule chain" })).hits).toHaveLength(1);
      expect((yield* sheets.search({ query: "nowhere" })).hits).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses agent pages past the page cap without changing them", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("P", 199),
        focus: false,
      });
      const error = yield* sheets
        .appendPages({ threadId: WORKTREE_THREAD, pages: agentPages("Q", 3), focus: true })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "NoteSheetFullError", limit: "pages" });
      expect((yield* sheets.getAgentPages({ threadId: WORKTREE_THREAD })).revision).toBe(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to summarize a document it does not understand, and leaves it alone", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      for (const [index, document] of [
        "not json",
        '{"pages":[[]]}',
        '{"v":1,"current":0,"pages":[{"strokes":[]}]}',
      ].entries()) {
        const threadId = ThreadId.make(`malformed-${index}`);
        yield* sheets.save({ threadId, document, baseRevision: 0 }, IPAD);
        // Agent pages are a separate document, so an unreadable sheet does not block them.
        yield* sheets.appendPages({ threadId, pages: agentPages("Q"), focus: true });
        const summaryError = yield* sheets.summarize({ threadId }).pipe(Effect.flip);
        expect(summaryError._tag).toBe("NoteSheetMalformedError");
        expect(yield* sheets.get({ threadId })).toMatchObject({ document, revision: 1 });
      }
    }).pipe(Effect.provide(layer));
  });
});
