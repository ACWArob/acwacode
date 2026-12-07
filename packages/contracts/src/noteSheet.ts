import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** UTF-8 bytes of the opaque document JSON. */
export const NOTE_SHEET_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
/** Decoded bytes of an exported PDF. */
export const NOTE_SHEET_PDF_MAX_BYTES = 40 * 1024 * 1024;

export const NoteSheetGetInput = Schema.Struct({
  threadId: ThreadId,
  /** The revision the caller already holds; the document is left out when it is still current. */
  sinceRevision: Schema.optionalKey(NonNegativeInt),
});
export type NoteSheetGetInput = typeof NoteSheetGetInput.Type;

/** A thread with no saved sheet has revision 0 and a null document. */
export const NoteSheetGetResult = Schema.Struct({
  document: Schema.NullOr(Schema.String),
  revision: NonNegativeInt,
  updatedAt: Schema.NullOr(IsoDateTime),
  /** Set when `sinceRevision` is still current, so `document` is null. */
  unchanged: Schema.optionalKey(Schema.Literal(true)),
});
export type NoteSheetGetResult = typeof NoteSheetGetResult.Type;

/** Spare room, since clients drop sheets whose thread is gone. */
export const NOTE_SHEET_RECENT_LIMIT = 30;

export const NoteSheetListRecentInput = Schema.Struct({});
export type NoteSheetListRecentInput = typeof NoteSheetListRecentInput.Type;

/** Which threads have a saved sheet, newest first. Never carries a document. */
export const NoteSheetListRecentResult = Schema.Struct({
  sheets: Schema.Array(Schema.Struct({ threadId: ThreadId, updatedAt: IsoDateTime })),
});
export type NoteSheetListRecentResult = typeof NoteSheetListRecentResult.Type;

export const NOTE_SHEET_SEARCH_LIMIT = 40;

export const NoteSheetSearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type NoteSheetSearchInput = typeof NoteSheetSearchInput.Type;

/** Pages whose title or typed text holds every word, most recently saved sheets first. */
export const NoteSheetSearchResult = Schema.Struct({
  hits: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      pageIndex: NonNegativeInt,
      title: Schema.optionalKey(Schema.String),
      snippet: Schema.String,
    }),
  ),
  /** More pages matched than were returned. */
  truncated: Schema.Boolean,
});
export type NoteSheetSearchResult = typeof NoteSheetSearchResult.Type;

export class NoteSheetListError extends Schema.TaggedError<NoteSheetListError>()(
  "NoteSheetListError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to list note sheets.";
  }
}

export const NoteSheetSaveInput = Schema.Struct({
  threadId: ThreadId,
  /** Opaque JSON owned by the client. */
  document: Schema.String,
  /** The revision this edit started from; 0 when no sheet was saved yet. */
  baseRevision: NonNegativeInt,
  /**
   * `noteInkHash`es of the strokes and items this device erased. When present, the server keeps
   * any stored ink the document leaves out that is not named here; old clients omit it.
   */
  erased: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(16))).check(Schema.isMaxLength(100_000)),
  ),
});
export type NoteSheetSaveInput = typeof NoteSheetSaveInput.Type;

export const NoteSheetSaveResult = Schema.Struct({
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  /** Stored strokes and items the save left out without erasing them, which the server kept. */
  keptEntries: Schema.optional(NonNegativeInt),
});
export type NoteSheetSaveResult = typeof NoteSheetSaveResult.Type;

/** Earlier versions kept per sheet; older ones are pruned. */
export const NOTE_SHEET_HISTORY_LIMIT = 50;

export const NoteSheetListHistoryInput = Schema.Struct({ threadId: ThreadId });
export type NoteSheetListHistoryInput = typeof NoteSheetListHistoryInput.Type;

/** Saved earlier versions, newest first. Never carries a document. */
export const NoteSheetListHistoryResult = Schema.Struct({
  versions: Schema.Array(
    Schema.Struct({ revision: NonNegativeInt, savedAt: IsoDateTime, pageCount: NonNegativeInt }),
  ),
});
export type NoteSheetListHistoryResult = typeof NoteSheetListHistoryResult.Type;

export const NoteSheetRestoreInput = Schema.Struct({
  threadId: ThreadId,
  revision: NonNegativeInt,
});
export type NoteSheetRestoreInput = typeof NoteSheetRestoreInput.Type;

/** Only the writing device (a tablet, the iPad) changes a note sheet; every other client reads it. */
export class NoteSheetReadOnlyDeviceError extends Schema.TaggedError<NoteSheetReadOnlyDeviceError>()(
  "NoteSheetReadOnlyDeviceError",
  { threadId: ThreadId, deviceType: Schema.String },
) {
  override get message(): string {
    return "Only the iPad writes this note sheet; this device can only read it.";
  }
}

export class NoteSheetVersionNotFoundError extends Schema.TaggedError<NoteSheetVersionNotFoundError>()(
  "NoteSheetVersionNotFoundError",
  { threadId: ThreadId, revision: NonNegativeInt },
) {
  override get message(): string {
    return `Version ${this.revision} of this note sheet is no longer kept.`;
  }
}

/** A full copy of the sheet kept on "check my work" and on page turns; never overwritten. */
export const NoteSheetKeepCopyInput = Schema.Struct({
  threadId: ThreadId,
  reason: Schema.Literals(["check", "page"]),
});
export type NoteSheetKeepCopyInput = typeof NoteSheetKeepCopyInput.Type;

export const NoteSheetCopyId = Schema.String.check(Schema.isPattern(/^\d{1,16}-(?:check|page)$/));

export const NoteSheetKeepCopyResult = Schema.Struct({
  /** Null when the thread has no saved sheet yet. */
  copyId: Schema.NullOr(NoteSheetCopyId),
});
export type NoteSheetKeepCopyResult = typeof NoteSheetKeepCopyResult.Type;

export const NoteSheetRestoreCopyInput = Schema.Struct({
  threadId: ThreadId,
  copyId: NoteSheetCopyId,
});
export type NoteSheetRestoreCopyInput = typeof NoteSheetRestoreCopyInput.Type;

export class NoteSheetCopyNotFoundError extends Schema.TaggedError<NoteSheetCopyNotFoundError>()(
  "NoteSheetCopyNotFoundError",
  { threadId: ThreadId, copyId: Schema.String },
) {
  override get message(): string {
    return "This copy of the note sheet is no longer kept (copies last 7 days).";
  }
}

export const NoteSheetSavePdfInput = Schema.Struct({
  threadId: ThreadId,
  fileName: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  pdfBase64: Schema.String,
});
export type NoteSheetSavePdfInput = typeof NoteSheetSavePdfInput.Type;

export const NoteSheetSavePdfResult = Schema.Struct({
  /** Workspace-relative, such as `notes/lecture-3.pdf`. */
  path: Schema.String,
});
export type NoteSheetSavePdfResult = typeof NoteSheetSavePdfResult.Type;

export class NoteSheetConflictError extends Schema.TaggedError<NoteSheetConflictError>()(
  "NoteSheetConflictError",
  {
    threadId: ThreadId,
    currentRevision: NonNegativeInt,
  },
) {
  override get message(): string {
    return "The note sheet changed on another device since it was loaded.";
  }
}

export class NoteSheetTooLargeError extends Schema.TaggedError<NoteSheetTooLargeError>()(
  "NoteSheetTooLargeError",
  {
    byteLength: NonNegativeInt,
    limitBytes: NonNegativeInt,
  },
) {
  override get message(): string {
    return `The note sheet is too large to save (limit ${Math.floor(this.limitBytes / (1024 * 1024))} MiB).`;
  }
}

export class NoteSheetInvalidPdfError extends Schema.TaggedError<NoteSheetInvalidPdfError>()(
  "NoteSheetInvalidPdfError",
  {},
) {
  override get message(): string {
    return "The exported file is not a PDF.";
  }
}

export class NoteSheetPathRefusedError extends Schema.TaggedError<NoteSheetPathRefusedError>()(
  "NoteSheetPathRefusedError",
  {
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return "Note PDFs can only be saved in the project's notes folder.";
  }
}

export class NoteSheetWorkspaceNotFoundError extends Schema.TaggedError<NoteSheetWorkspaceNotFoundError>()(
  "NoteSheetWorkspaceNotFoundError",
  {
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return "The thread has no project folder to save the PDF into.";
  }
}

export class NoteSheetStorageError extends Schema.TaggedError<NoteSheetStorageError>()(
  "NoteSheetStorageError",
  {
    threadId: ThreadId,
    operation: Schema.Literals(["read", "decode", "write", "resolve-workspace"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the note sheet.`;
  }
}

/** A view command another device of the same environment should carry out; never stored. */
export const RemoteUiCommandKind = Schema.Literals([
  "next-page",
  "previous-page",
  "new-page",
  "undo",
  "redo",
  "ask-about-page",
  "save-pdf",
  "open-notes",
  "close-notes",
  "go-to-page",
  /** The server stored a new revision of the thread's sheet; open copies behind it reload. */
  "sheet-saved",
]);
export type RemoteUiCommandKind = typeof RemoteUiCommandKind.Type;

export const RemoteUiCommand = Schema.Struct({
  threadId: ThreadId,
  command: RemoteUiCommandKind,
  /** The 0-based page "go-to-page" turns to. */
  pageIndex: Schema.optionalKey(NonNegativeInt),
  /** The revision "sheet-saved" announces. */
  revision: Schema.optionalKey(NonNegativeInt),
  /** The sending client tab, which never receives its own command back. */
  originClientId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** Epoch milliseconds on the sender; receivers drop stale commands. */
  issuedAt: NonNegativeInt,
});
export type RemoteUiCommand = typeof RemoteUiCommand.Type;

export const RemoteUiCommandsSubscribeInput = Schema.Struct({
  clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type RemoteUiCommandsSubscribeInput = typeof RemoteUiCommandsSubscribeInput.Type;

/** Base64 of the PNG a writing device shows; the server keeps only the latest per thread. */
const NOTE_SHEET_LIVE_SNAPSHOT_MAX_BASE64 = 12 * 1024 * 1024;

export const NoteSheetPutLiveSnapshotInput = Schema.Struct({
  threadId: ThreadId,
  pageIndex: NonNegativeInt,
  device: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  pngBase64: Schema.String.check(Schema.isMaxLength(NOTE_SHEET_LIVE_SNAPSHOT_MAX_BASE64)),
});
export type NoteSheetPutLiveSnapshotInput = typeof NoteSheetPutLiveSnapshotInput.Type;

export const NoteSheetGetLiveSnapshotInput = Schema.Struct({ threadId: ThreadId });
export type NoteSheetGetLiveSnapshotInput = typeof NoteSheetGetLiveSnapshotInput.Type;

export const NoteSheetGetLiveSnapshotResult = Schema.Struct({
  snapshot: Schema.NullOr(
    Schema.Struct({
      pageIndex: NonNegativeInt,
      device: Schema.String,
      pngBase64: Schema.String,
      /** Measured on the server, so device clocks never skew it. */
      ageMs: NonNegativeInt,
    }),
  ),
});
export type NoteSheetGetLiveSnapshotResult = typeof NoteSheetGetLiveSnapshotResult.Type;
