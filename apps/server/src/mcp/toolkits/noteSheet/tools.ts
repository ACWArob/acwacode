import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { NOTE_SHEET_ADD_PAGE_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as NoteSheets from "../../../noteSheets/NoteSheets.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// [x, y] as a plain array: a tuple's JSON Schema has no `items`, which Gemini rejects for the whole tool list.
const Point = Schema.Array(Schema.Finite).annotate({ description: "[x, y]" });
const Label = Schema.optional(Schema.String);

const Shape = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("box"),
    x: Schema.Finite,
    y: Schema.Finite,
    w: Schema.Finite,
    h: Schema.Finite,
    label: Label,
  }),
  Schema.Struct({
    type: Schema.Literal("circle"),
    cx: Schema.Finite,
    cy: Schema.Finite,
    r: Schema.Finite,
    label: Label,
  }),
  Schema.Struct({ type: Schema.Literal("arrow"), from: Point, to: Point, label: Label }),
  Schema.Struct({ type: Schema.Literal("line"), from: Point, to: Point }),
  Schema.Struct({ type: Schema.Literal("axes"), xLabel: Label, yLabel: Label }),
  Schema.Struct({ type: Schema.Literal("points"), points: Schema.Array(Point) }),
]);

const Block = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("text"),
    text: Schema.String,
    style: Schema.optional(
      Schema.Literals(["heading", "body", "step", "note"]).annotate({
        description: "step is auto-numbered. Default body.",
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("math"),
    lines: Schema.Array(Schema.String).annotate({
      description: "One LaTeX equation or step per line, without $.",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("space"),
    height: Schema.Literals(["small", "medium", "large"]).annotate({
      description: "Blank room for the user to write in.",
    }),
  }),
  Schema.Struct({ type: Schema.Literal("table"), rows: Schema.Array(Schema.Array(Schema.String)) }),
  Schema.Struct({
    type: Schema.Literal("diagram"),
    shapes: Schema.Array(Shape).annotate({
      description:
        "Coordinates 0-100 with (0,0) bottom-left; a box's x,y is its lower-left corner; circle r is % of height.",
    }),
  }),
]);

// It changes only the caller's thread's note sheet, not its workspace, so read-only sandboxes
// and plan mode may use it, as with html_render.
const NoteSheetAddPageTool = Tool.make(NOTE_SHEET_ADD_PAGE_TOOL_NAME, {
  description:
    'Add a page to the agent pages beside this thread, laid out from blocks in agent ink. Agent pages show on the user\'s Mac and never change their handwritten sheet; they copy a page onto it themselves. Answer in chat by default; use this only when the user\'s message asks for their sheet, a page, paper, the PDF or their notes ("hint on my sheet", "work it out on the note sheet") or to answer by hand, never just because the sheet is open. For questions the user will answer by hand, such as exam practice, give each question a space block and leave the answer out. Write math as LaTeX so it is typeset: inline in $…$ in text and table cells (e.g. $T(n) = \\Theta(n^{\\log_b a})$, $\\frac{n}{2}$). Long content continues on more pages. Don\'t repeat the page in your reply.',
  parameters: Schema.Struct({
    title: Schema.String,
    blocks: Schema.Array(Block),
    focus: Schema.optional(
      Schema.Boolean.annotate({
        description: "Open the agent pages on the new page. Default true.",
      }),
    ),
  }),
  success: Schema.Struct({
    noteSheetPages: Schema.Struct({
      threadId: Schema.String,
      firstPageIndex: Schema.Int,
      pageCount: Schema.Int,
      revision: Schema.Int,
    }),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Add a note sheet page")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const NoteSheetReadTool = Tool.make("note_sheet_read", {
  description:
    "List the pages on the user's note sheet for this thread: titles, typed text, and how many pen strokes each has. Handwriting itself is only visible when the user attaches the page.",
  success: Schema.Struct({
    pageCount: Schema.Int,
    currentPage: Schema.Int,
    pages: Schema.Array(
      Schema.Struct({
        index: Schema.Int,
        title: Schema.optional(Schema.String),
        typedText: Schema.String,
        strokeCount: Schema.Int,
        hasBackground: Schema.Boolean,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
  ],
})
  .annotate(Tool.Title, "Read the note sheet")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Like add_page it changes only the caller's thread's note sheet, never its workspace.
const NoteSheetDeletePagesTool = Tool.make("note_sheet_delete_pages", {
  description:
    "Delete agent pages (pages note_sheet_add_page added) for this thread. The user's handwritten sheet is never changed. Use only when the user asks to delete agent pages. Pass the 0-based agent page indexes from earlier note_sheet_add_page results.",
  parameters: Schema.Struct({
    pageIndexes: Schema.Array(Schema.Int).annotate({
      description: "0-based agent page indexes.",
    }),
  }),
  success: Schema.Struct({
    // Same shape as add_page's, so open clients reload the sheet.
    noteSheetPages: Schema.Struct({
      threadId: Schema.String,
      firstPageIndex: Schema.Int,
      pageCount: Schema.Int,
      revision: Schema.Int,
    }),
    removed: Schema.Int,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
  ],
})
  .annotate(Tool.Title, "Delete note sheet pages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const SheetPageIndex = Schema.Int.annotate({ description: "0-based, from note_sheet_read." });
// Same shape as add_page's, so open clients reload the sheet.
const NoteSheetPagesResult = Schema.Struct({
  threadId: Schema.String,
  firstPageIndex: Schema.Int,
  pageCount: Schema.Int,
  revision: Schema.Int,
});

// A view change on the user's devices: it stores nothing, so every sandbox mode may use it.
const NoteSheetGoToPageTool = Tool.make("note_sheet_go_to_page", {
  description:
    "Turn the user's note sheet for this thread to a page, on all their devices showing it. Use when they ask to go to, show or open a page of their sheet.",
  parameters: Schema.Struct({ pageIndex: SheetPageIndex }),
  success: Schema.Struct({ message: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
  ],
})
  .annotate(Tool.Title, "Turn the note sheet to a page")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Like add_page it changes only the caller's thread's note sheet, never its workspace.
const NoteSheetReplacePageTool = Tool.make("note_sheet_replace_page", {
  description:
    "Rewrite one agent page (one note_sheet_add_page added) in place. The user's handwritten sheet is never changed. Use when they ask to redo, fix or update a page you made. Takes blocks as note_sheet_add_page does, and they must fit one page.",
  parameters: Schema.Struct({
    pageIndex: Schema.Int.annotate({ description: "0-based agent page index." }),
    title: Schema.String,
    blocks: Schema.Array(Block),
  }),
  success: Schema.Struct({
    noteSheetPages: NoteSheetPagesResult,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    SecureRandom.SecureRandom,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
  ],
})
  .annotate(Tool.Title, "Rewrite a note sheet page")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Like add_page it changes only the caller's thread's note sheet, never its workspace.
const NoteSheetCheatSheetTool = Tool.make("note_sheet_make_cheatsheet", {
  description:
    "Make a one-page printable exam cheat sheet as a new agent page (never on the user's handwritten sheet): US letter, columns, the largest type that fits and never under 7 pt. Pick the key formulas, definitions and patterns from their pages; keep lines short and write math as `$…$`. If it does not fit, it says how much to cut. It adds a new page each time.",
  parameters: Schema.Struct({
    title: Schema.String,
    sections: Schema.Array(
      Schema.Struct({ heading: Schema.String, lines: Schema.Array(Schema.String) }),
    ),
    columns: Schema.optional(Schema.Int.annotate({ description: "1-4; chosen when omitted." })),
  }),
  success: Schema.Struct({
    noteSheetPages: NoteSheetPagesResult,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    SecureRandom.SecureRandom,
    ThreadManagementService.ThreadManagementService,
    NoteSheets.NoteSheets,
  ],
})
  .annotate(Tool.Title, "Make an exam cheat sheet")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const NoteSheetToolkit = Toolkit.make(
  NoteSheetAddPageTool,
  NoteSheetReadTool,
  NoteSheetDeletePagesTool,
  NoteSheetGoToPageTool,
  NoteSheetReplacePageTool,
  NoteSheetCheatSheetTool,
);
