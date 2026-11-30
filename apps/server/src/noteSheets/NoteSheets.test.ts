import {
  NOTE_SHEET_DOCUMENT_MAX_BYTES,
  NOTE_SHEET_PDF_MAX_BYTES,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as NoteSheets from "./NoteSheets.ts";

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
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-note-sheets-test-" })),
    Layer.provide(NodeServices.layer),
  );
  return { writes, layer };
};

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
      expect((yield* sheets.get({ threadId: PROJECT_THREAD })).revision).toBe(0);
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
});
