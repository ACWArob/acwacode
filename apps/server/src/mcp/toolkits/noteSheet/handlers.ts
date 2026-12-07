import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { composeCheatSheet } from "@t3tools/shared/noteCheatSheet";
import { composeNotePage, type NotePageSpec } from "@t3tools/shared/noteSheetCompose";
import { NOTE_SHEET_ADD_PAGE_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import * as NoteSheets from "../../../noteSheets/NoteSheets.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { NoteSheetToolkit } from "./tools.ts";

const failure = (code: "invalid_request" | "orchestration_error") => (error: { message: string }) =>
  Effect.fail(new OrchestratorMcpFailure({ code, message: error.message }));

/** Starts text ids no other call on the sheet shares. */
const newIdPrefix = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.uuidV4()),
  Effect.orDie,
  Effect.map((uuid) => uuid.slice(0, 8)),
);

const composePages = Effect.fnUntraced(function* (spec: NotePageSpec) {
  const composed = composeNotePage(spec, { idPrefix: yield* newIdPrefix });
  if (composed.ok) return composed.pages;
  return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: composed.problem });
});

const composeOnePage = Effect.fnUntraced(function* (spec: NotePageSpec) {
  const [page, ...rest] = yield* composePages(spec);
  if (page !== undefined && rest.length === 0) return page;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: `The content needs ${rest.length + 1} pages; shorten it, or add the rest with note_sheet_add_page.`,
  });
});

const handlers = {
  note_sheet_add_page: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        NOTE_SHEET_ADD_PAGE_TOOL_NAME,
      );
      const pages = yield* composePages(input);
      const noteSheets = yield* NoteSheets.NoteSheets;
      const added = yield* noteSheets
        .appendPages({
          threadId: thread.threadId,
          pages,
          focus: input.focus ?? true,
        })
        .pipe(
          Effect.catchTags({
            NoteSheetFullError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      const range =
        added.pageCount === 1
          ? `page ${added.firstPageIndex + 1}`
          : `pages ${added.firstPageIndex + 1}-${added.firstPageIndex + added.pageCount}`;
      return {
        noteSheetPages: { threadId: thread.threadId, ...added },
        message: `Added ${range} to the agent pages on the user's Mac; their handwritten sheet is unchanged. Don't repeat its content in your reply.`,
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
        message: `Deleted ${deleted.removed} agent page${deleted.removed === 1 ? "" : "s"}; ${deleted.pageCount} left.`,
      };
    }),
  ),
  note_sheet_go_to_page: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "note_sheet_go_to_page",
      );
      const noteSheets = yield* NoteSheets.NoteSheets;
      const { pageCount } = yield* noteSheets
        .showPage({ threadId: thread.threadId, pageIndex: input.pageIndex })
        .pipe(
          Effect.catchTags({
            NoteSheetPageRangeError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      return {
        message: `Asked the user's devices showing this thread to turn to page ${input.pageIndex + 1} of ${pageCount}.`,
      };
    }),
  ),
  note_sheet_replace_page: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "note_sheet_replace_page",
      );
      const page = yield* composeOnePage(input);
      const noteSheets = yield* NoteSheets.NoteSheets;
      const { revision } = yield* noteSheets
        .replacePage({ threadId: thread.threadId, pageIndex: input.pageIndex, page })
        .pipe(
          Effect.catchTags({
            NoteSheetPageRangeError: failure("invalid_request"),
            NoteSheetFullError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      return {
        noteSheetPages: {
          threadId: thread.threadId,
          firstPageIndex: input.pageIndex,
          pageCount: 1,
          revision,
        },
        message: `Rewrote agent page ${input.pageIndex + 1}. Don't repeat its content in your reply.`,
      };
    }),
  ),
  note_sheet_make_cheatsheet: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "note_sheet_make_cheatsheet",
      );
      const sheet = composeCheatSheet(input, { idPrefix: yield* newIdPrefix });
      if (!sheet.ok) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: sheet.problem,
        });
      }
      const noteSheets = yield* NoteSheets.NoteSheets;
      const { threadId } = thread;
      // Always a new page: rewriting an old one would print over whatever the user changed on it.
      const saved = yield* noteSheets
        .appendPages({ threadId, pages: [sheet.page], focus: true })
        .pipe(
          Effect.catchTags({
            NoteSheetFullError: failure("invalid_request"),
            NoteSheetMalformedError: failure("orchestration_error"),
            NoteSheetStorageError: failure("orchestration_error"),
          }),
        );
      const report = `${sheet.points} pt in ${sheet.columns} columns, about ${Math.round(sheet.filled * 100)}% full.`;
      return {
        noteSheetPages: { threadId, ...saved },
        message: [
          `Cheat sheet is agent page ${saved.firstPageIndex + 1}: ${report}`,
          ...sheet.warnings,
          "Tell the user to open it from the chat, tap Add to my sheet, then print it with Save page as letter PDF in the sheet's ⋯ menu.",
        ].join(" "),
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
