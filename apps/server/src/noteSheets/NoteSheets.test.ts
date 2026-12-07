import {
  NOTE_SHEET_DOCUMENT_MAX_BYTES,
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
import { composeNotePage, type NotePageJson } from "@t3tools/shared/noteSheetCompose";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as NoteSheets from "./NoteSheets.ts";
import * as RemoteUiCommands from "./RemoteUiCommands.ts";

const WORKTREE_THREAD = ThreadId.make("thread-worktree");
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

      const first = yield* sheets.save({
        threadId: WORKTREE_THREAD,
        document: '{"pages":[1]}',
        baseRevision: 0,
      });
      expect(first.revision).toBe(1);
      const second = yield* sheets.save({
        threadId: WORKTREE_THREAD,
        document: '{"pages":[1,2]}',
        baseRevision: 1,
      });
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
        yield* sheets.save({ threadId, document: "ink", baseRevision: 0 });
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

  it.effect("refuses a save from a stale revision and keeps the stored sheet", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      yield* sheets.save({ threadId: WORKTREE_THREAD, document: "phone", baseRevision: 0 });
      const conflict = yield* sheets
        .save({ threadId: WORKTREE_THREAD, document: "laptop", baseRevision: 0 })
        .pipe(Effect.flip);
      expect(conflict._tag).toBe("NoteSheetConflictError");
      expect(conflict).toMatchObject({ currentRevision: 1 });
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toMatchObject({
        document: "phone",
        revision: 1,
      });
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
        yield* sheets.save({ threadId, document: pages(1, 2, 3), baseRevision: 0 });
        yield* sheets.save({ threadId, document: pages(1, 2, 3, 4), baseRevision: 1 });
        yield* sheets.save({ threadId, document: pages(1, 2, 3, 4, 5), baseRevision: 2 });
        // A device overwrote the sheet with fewer pages.
        yield* sheets.save({ threadId, document: pages(9), baseRevision: 3 });
        const listed = yield* sheets.listHistory({ threadId });
        expect(listed.versions.map(({ revision, pageCount }) => [revision, pageCount])).toEqual([
          [3, 5],
          [1, 3],
        ]);

        const restored = yield* sheets.restore({ threadId, revision: 3 });
        expect(restored.revision).toBe(5);
        expect((yield* sheets.get({ threadId })).document).toBe(pages(1, 2, 3, 4, 5));
        expect((yield* sheets.listHistory({ threadId })).versions.map((v) => v.revision)).toEqual([
          4, 3, 1,
        ]);
        const missing = yield* sheets.restore({ threadId, revision: 99 }).pipe(Effect.flip);
        expect(missing._tag).toBe("NoteSheetVersionNotFoundError");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("refuses a document over the size cap without storing it", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const error = yield* sheets
        .save({
          threadId: WORKTREE_THREAD,
          document: "x".repeat(NOTE_SHEET_DOCUMENT_MAX_BYTES + 1),
          baseRevision: 0,
        })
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
      const stored = JSON.parse((yield* sheets.get({ threadId: WORKTREE_THREAD })).document!);
      expect(stored).toMatchObject({ v: 1, current: 0, paper: "lined" });
      expect(stored.pages.map((page: NotePageJson) => page.n)).toEqual(["Problem 1", "Problem 2"]);
      expect(yield* sheets.summarize({ threadId: WORKTREE_THREAD })).toMatchObject({
        pageCount: 2,
        currentPage: 0,
        pages: [
          { index: 0, title: "Problem 1", typedText: "Problem 1\nShow that 2 + 2 = 4." },
          { index: 1, title: "Problem 2", hasBackground: false },
        ],
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "appends after a legacy sheet's ink, writing on its blank last page, and stale saves conflict",
    () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const sheets = yield* NoteSheets.NoteSheets;
        yield* sheets.save({
          threadId: WORKTREE_THREAD,
          document: LEGACY_DOCUMENT,
          baseRevision: 0,
        });
        const appended = yield* sheets.appendPages({
          threadId: WORKTREE_THREAD,
          pages: agentPages("Exam"),
          focus: false,
        });
        expect(appended).toEqual({ firstPageIndex: 1, pageCount: 1, revision: 2 });
        const stored = JSON.parse((yield* sheets.get({ threadId: WORKTREE_THREAD })).document!);
        expect(stored.paper).toBe("grid");
        expect(stored.current).toBe(0);
        expect(stored.pages).toHaveLength(2);
        expect(stored.pages[0]).toEqual(JSON.parse(LEGACY_DOCUMENT).pages[0]);
        expect((yield* sheets.summarize({ threadId: WORKTREE_THREAD })).pages[0]).toEqual({
          index: 0,
          typedText: "",
          strokeCount: 1,
          hasBackground: false,
        });

        // The client that loaded revision 1 must reload before it can save over the new page.
        const conflict = yield* sheets
          .save({ threadId: WORKTREE_THREAD, document: LEGACY_DOCUMENT, baseRevision: 1 })
          .pipe(Effect.flip);
        expect(conflict).toMatchObject({ _tag: "NoteSheetConflictError", currentRevision: 2 });
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "deletes pages by index, keeps the current page in place, and rejects bad indexes",
    () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const sheets = yield* NoteSheets.NoteSheets;
        yield* sheets.appendPages({
          threadId: WORKTREE_THREAD,
          pages: agentPages("P", 3),
          focus: false,
        });
        expect(
          yield* sheets.deletePages({ threadId: WORKTREE_THREAD, pageIndexes: [0, 1] }),
        ).toEqual({
          removed: 2,
          pageCount: 1,
          currentPage: 0,
          revision: 2,
        });
        const stored = JSON.parse((yield* sheets.get({ threadId: WORKTREE_THREAD })).document!);
        expect(stored.pages.map((page: NotePageJson) => page.n)).toEqual(["P 3"]);
        expect(stored.current).toBe(0);
        const error = yield* sheets
          .deletePages({ threadId: WORKTREE_THREAD, pageIndexes: [5] })
          .pipe(Effect.flip);
        expect(error).toMatchObject({ _tag: "NoteSheetPageRangeError", pageCount: 1 });
        yield* sheets.deletePages({ threadId: WORKTREE_THREAD, pageIndexes: [0] });
        expect(
          JSON.parse((yield* sheets.get({ threadId: WORKTREE_THREAD })).document!).pages,
        ).toEqual([[]]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("rewrites a page's agent content and keeps the user's own", () => {
    const { layer } = setup();
    const userInk = { t: "p", c: "#111827", w: 2, d: [1, 2, 0.5, 3, 4, 0.5] };
    const userText = { k: "t", id: "mine", x: 9, y: 9, w: 200, text: "my note", z: 28, a: "m" };
    const image = {
      k: "i",
      id: "photo",
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      src: "data:image/png;base64,AA",
    };
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const [first] = agentPages("Old");
      const mixed = { ...first!, s: [...first!.s, userInk], i: [...first!.i, userText, image] };
      yield* sheets.save({
        threadId: WORKTREE_THREAD,
        document: JSON.stringify({ v: 1, current: 1, paper: "grid", pages: [mixed, []] }),
        baseRevision: 0,
      });
      const [next] = agentPages("New");
      expect(
        yield* sheets.replacePage({ threadId: WORKTREE_THREAD, pageIndex: 0, page: next! }),
      ).toEqual({ revision: 2 });
      const stored = JSON.parse((yield* sheets.get({ threadId: WORKTREE_THREAD })).document!);
      expect(stored.current).toBe(0);
      expect(stored.pages).toHaveLength(2);
      expect(stored.pages[0].n).toBe("New 1");
      expect(stored.pages[0].s).toEqual([...next!.s, userInk]);
      expect(stored.pages[0].i).toEqual([...next!.i, userText, image]);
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
      yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("P", 3),
        focus: true,
      });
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
      yield* sheets.save({ threadId: WORKTREE_THREAD, document: LEGACY_DOCUMENT, baseRevision: 0 });
      yield* sheets.appendPages({
        threadId: WORKTREE_THREAD,
        pages: agentPages("P"),
        focus: false,
      });
      yield* sheets
        .save({ threadId: WORKTREE_THREAD, document: '{"pages":[2]}', baseRevision: 0 })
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
      expect(announced).toEqual([
        { command: "sheet-saved", revision: 1 },
        { command: "sheet-saved", revision: 2 },
      ]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("finds titles and typed text across sheets, with the page to jump to", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const typed = { k: "t", id: "mine", x: 0, y: 0, w: 200, text: "the Chain rule", z: 28 };
      const long = { ...typed, id: "long", text: `${"filler ".repeat(300)}zeta` };
      yield* sheets.save({
        threadId: WORKTREE_THREAD,
        document: JSON.stringify({
          v: 1,
          current: 0,
          pages: [[], { s: [], i: [typed] }, { s: [], i: [long] }],
        }),
        baseRevision: 0,
      });
      yield* sheets.appendPages({
        threadId: PROJECT_THREAD,
        pages: agentPages("Limits"),
        focus: true,
      });
      expect(yield* sheets.search({ query: "rule chain" })).toEqual({
        hits: [{ threadId: WORKTREE_THREAD, pageIndex: 1, snippet: "the Chain rule" }],
        truncated: false,
      });
      expect((yield* sheets.search({ query: "limits" })).hits).toMatchObject([
        { threadId: PROJECT_THREAD, title: "Limits 1" },
      ]);
      // Deep in a long page.
      expect((yield* sheets.search({ query: "zeta" })).hits).toMatchObject([{ pageIndex: 2 }]);
      yield* sheets.save({
        threadId: ThreadId.make("thread-gone"),
        document: JSON.stringify({ v: 1, current: 0, pages: [{ s: [], i: [typed] }] }),
        baseRevision: 0,
      });
      expect((yield* sheets.search({ query: "rule chain" })).hits).toHaveLength(1);
      expect((yield* sheets.search({ query: "nowhere" })).hits).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses pages past the page cap without changing the sheet", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      const full = JSON.stringify({
        v: 1,
        current: 0,
        paper: "lined",
        pages: Array.from({ length: 199 }, () => []),
      });
      yield* sheets.save({ threadId: WORKTREE_THREAD, document: full, baseRevision: 0 });
      const error = yield* sheets
        .appendPages({ threadId: WORKTREE_THREAD, pages: agentPages("Q", 3), focus: true })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "NoteSheetFullError", limit: "pages" });
      expect(yield* sheets.get({ threadId: WORKTREE_THREAD })).toMatchObject({
        document: full,
        revision: 1,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to change or summarize a document it does not understand", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const sheets = yield* NoteSheets.NoteSheets;
      for (const [index, document] of [
        "not json",
        '{"pages":[[]]}',
        '{"v":1,"current":0,"pages":[{"strokes":[]}]}',
      ].entries()) {
        const threadId = ThreadId.make(`malformed-${index}`);
        yield* sheets.save({ threadId, document, baseRevision: 0 });
        const appendError = yield* sheets
          .appendPages({ threadId, pages: agentPages("Q"), focus: true })
          .pipe(Effect.flip);
        expect(appendError._tag).toBe("NoteSheetMalformedError");
        const summaryError = yield* sheets.summarize({ threadId }).pipe(Effect.flip);
        expect(summaryError._tag).toBe("NoteSheetMalformedError");
        expect(yield* sheets.get({ threadId })).toMatchObject({ document, revision: 1 });
      }
    }).pipe(Effect.provide(layer));
  });
});
