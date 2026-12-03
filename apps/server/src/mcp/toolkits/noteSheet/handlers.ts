import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { composeNotePage } from "@t3tools/shared/noteSheetCompose";
import { NOTE_SHEET_ADD_PAGE_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import * as NoteSheets from "../../../noteSheets/NoteSheets.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { NoteSheetToolkit } from "./tools.ts";

const failure = (code: "invalid_request" | "orchestration_error") => (error: { message: string }) =>
  Effect.fail(new OrchestratorMcpFailure({ code, message: error.message }));

const handlers = {
  note_sheet_add_page: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        NOTE_SHEET_ADD_PAGE_TOOL_NAME,
      );
      const idPrefix = yield* SecureRandom.SecureRandom.pipe(
        Effect.flatMap((random) => random.uuidV4()),
        Effect.orDie,
      );
      const composed = composeNotePage(input, { idPrefix: idPrefix.slice(0, 8) });
      if (!composed.ok) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: composed.problem,
        });
      }
      const noteSheets = yield* NoteSheets.NoteSheets;
      const added = yield* noteSheets
        .appendPages({
          threadId: thread.threadId,
          pages: composed.pages,
          focus: input.focus ?? true,
        })
        .pipe(
          Effect.catchTags({
            NoteSheetFullError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      const pages =
        added.pageCount === 1
          ? `page ${added.firstPageIndex + 1}`
          : `pages ${added.firstPageIndex + 1}-${added.firstPageIndex + added.pageCount}`;
      return {
        noteSheetPages: { threadId: thread.threadId, ...added },
        message: `Added ${pages} to the user's note sheet. Don't repeat its content in your reply.`,
      };
    }),
  ),
  note_sheet_delete_pages: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "note_sheet_delete_pages",
      );
      const noteSheets = yield* NoteSheets.NoteSheets;
      const deleted = yield* noteSheets
        .deletePages({ threadId: thread.threadId, pageIndexes: input.pageIndexes })
        .pipe(
          Effect.catchTags({
            NoteSheetPageRangeError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      return {
        noteSheetPages: {
          threadId: thread.threadId,
          firstPageIndex: deleted.currentPage,
          pageCount: 1,
          revision: deleted.revision,
        },
        removed: deleted.removed,
        message: `Deleted ${deleted.removed} page${deleted.removed === 1 ? "" : "s"}; the sheet has ${deleted.pageCount} now.`,
      };
    }),
  ),
  note_sheet_read: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "note_sheet_read");
      const noteSheets = yield* NoteSheets.NoteSheets;
      return yield* noteSheets.summarize({ threadId: thread.threadId }).pipe(
        Effect.catchTags({
          NoteSheetMalformedError: failure("orchestration_error"),
          NoteSheetStorageError: failure("orchestration_error"),
        }),
      );
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof NoteSheetToolkit.tools>;

export const layer = McpToolAccess.toLayer(NoteSheetToolkit, handlers);
