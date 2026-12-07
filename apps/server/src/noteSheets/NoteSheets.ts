import {
  IsoDateTime,
  NOTE_SHEET_DOCUMENT_MAX_BYTES,
  NOTE_SHEET_PDF_MAX_BYTES,
  NOTE_SHEET_RECENT_LIMIT,
  NOTE_SHEET_SEARCH_LIMIT,
  type NoteSheetSearchInput,
  type NoteSheetSearchResult,
  NonNegativeInt,
  NoteSheetConflictError,
  NOTE_SHEET_HISTORY_LIMIT,
  type NoteSheetListHistoryInput,
  type NoteSheetListHistoryResult,
  type NoteSheetRestoreInput,
  NoteSheetVersionNotFoundError,
  type NoteSheetGetInput,
  type NoteSheetGetResult,
  NoteSheetInvalidPdfError,
  NoteSheetListError,
  type NoteSheetListRecentResult,
  NoteSheetPathRefusedError,
  type NoteSheetSaveInput,
  type NoteSheetSavePdfInput,
  type NoteSheetSavePdfResult,
  type NoteSheetSaveResult,
  NoteSheetStorageError,
  NoteSheetTooLargeError,
  NoteSheetWorkspaceNotFoundError,
  ThreadId,
  type NoteSheetGetLiveSnapshotInput,
  type NoteSheetGetLiveSnapshotResult,
  type NoteSheetPutLiveSnapshotInput,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { NOTE_SHEET_MAX_PAGES, type NotePageJson } from "@t3tools/shared/noteSheetCompose";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as RemoteUiCommands from "./RemoteUiCommands.ts";
import {
  appendToSheet,
  deletePagesFromSheet,
  emptyStoredSheet,
  type NoteSheetSummary,
  parseStoredSheet,
  replacePageInSheet,
  searchSheet,
  summarizeSheet,
} from "./noteSheetDocument.ts";

export class NoteSheetMalformedError extends Schema.TaggedError<NoteSheetMalformedError>()(
  "NoteSheetMalformedError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return "The stored note sheet is not in a format this server can change.";
  }
}

export class NoteSheetFullError extends Schema.TaggedError<NoteSheetFullError>()(
  "NoteSheetFullError",
  { threadId: ThreadId, limit: Schema.Literals(["pages", "size"]) },
) {
  override get message(): string {
    return this.limit === "pages"
      ? `The note sheet would pass its ${NOTE_SHEET_MAX_PAGES}-page limit.`
      : "The note sheet would pass its size limit.";
  }
}

class NoteSheetPageRangeError extends Schema.TaggedError<NoteSheetPageRangeError>()(
  "NoteSheetPageRangeError",
  { threadId: ThreadId, pageCount: Schema.Number },
) {
  override get message(): string {
    return `Page numbers must be 0-based indexes below ${this.pageCount}; read the sheet first.`;
  }
}

const StoredNoteSheet = Schema.Struct({
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  document: Schema.String,
});
const StoredNoteSheetJson = Schema.fromJsonString(StoredNoteSheet);
const decodeStoredNoteSheet = Schema.decodeUnknownEffect(StoredNoteSheetJson);
const encodeStoredNoteSheet = Schema.encodeEffect(StoredNoteSheetJson);

type SheetKind = "user" | "agent";

/** `<revision>-<pageCount>-<savedAtMillis>.json` in a sheet's history folder. */
const HISTORY_FILE_NAME = /^(\d+)-(\d+)-(\d+)\.json$/;
/** A save keeps the version it replaces when the newest kept one is older than this. */
const HISTORY_SPACING_MS = 10 * 60 * 1000;

/** Pages in an opaque client document, or 0 when it cannot be read. */
const pageCountOf = (document: string): number => {
  try {
    const pages = (JSON.parse(document) as { pages?: unknown }).pages;
    return Array.isArray(pages) ? pages.length : 0;
  } catch {
    return 0;
  }
};

/** The names `sheetPath` writes; anything else in the folder is a temporary file. */
const SHEET_FILE_NAME = /^(?:[0-9a-f]{2})+\.json$/;
const PDF_MAGIC = "%PDF-";
const PDF_NAME_MAX_LENGTH = 120;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Null when the name tries to leave the notes folder. */
const notePdfStem = (fileName: string): string | null => {
  if (/[/\\]/.test(fileName) || fileName === "." || fileName === "..") return null;
  const stem = fileName
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    .replace(/[^\p{L}\p{N} ._-]+/gu, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s.-]+/, "")
    .slice(0, PDF_NAME_MAX_LENGTH)
    .replace(/[\s.-]+$/, "");
  if (stem === "") return "notes";
  return WINDOWS_RESERVED_NAME.test(stem) ? `${stem}-notes` : stem;
};

const decodedBase64Length = (value: string) =>
  Math.max(0, Math.floor((value.length * 3) / 4) - (value.match(/=+$/)?.[0].length ?? 0));

export class NoteSheets extends Context.Service<
  NoteSheets,
  {
    readonly get: (
      input: NoteSheetGetInput,
    ) => Effect.Effect<NoteSheetGetResult, NoteSheetStorageError>;
    /** The last saved sheets by file time, without reading any document. */
    readonly listRecent: () => Effect.Effect<NoteSheetListRecentResult, NoteSheetListError>;
    /** Reads every saved sheet for pages whose title or typed text matches. */
    readonly search: (
      input: NoteSheetSearchInput,
    ) => Effect.Effect<NoteSheetSearchResult, NoteSheetListError>;
    /** Kept earlier versions, newest first. */
    readonly listHistory: (
      input: NoteSheetListHistoryInput,
    ) => Effect.Effect<NoteSheetListHistoryResult, NoteSheetStorageError>;
    /** Saves a kept earlier version as the newest revision, keeping the one it replaces. */
    readonly restore: (
      input: NoteSheetRestoreInput,
    ) => Effect.Effect<NoteSheetSaveResult, NoteSheetVersionNotFoundError | NoteSheetStorageError>;
    /** Saves only when `baseRevision` is the stored revision, so two devices cannot overwrite each other. */
    readonly save: (
      input: NoteSheetSaveInput,
    ) => Effect.Effect<
      NoteSheetSaveResult,
      NoteSheetConflictError | NoteSheetTooLargeError | NoteSheetStorageError
    >;
    /** Writes `notes/<name>.pdf` in the thread's worktree, or its project folder. */
    readonly savePdf: (
      input: NoteSheetSavePdfInput,
    ) => Effect.Effect<
      NoteSheetSavePdfResult,
      | NoteSheetTooLargeError
      | NoteSheetInvalidPdfError
      | NoteSheetPathRefusedError
      | NoteSheetWorkspaceNotFoundError
      | NoteSheetStorageError
    >;
    /** The thread's agent-made pages, kept apart from the user's handwritten sheet. */
    readonly getAgentPages: (
      input: NoteSheetGetInput,
    ) => Effect.Effect<NoteSheetGetResult, NoteSheetStorageError>;
    /** Appends pages to the agent pages; `focus` makes the first new page current. */
    readonly appendPages: (input: {
      readonly threadId: ThreadId;
      readonly pages: ReadonlyArray<NotePageJson>;
      readonly focus: boolean;
    }) => Effect.Effect<
      { readonly firstPageIndex: number; readonly pageCount: number; readonly revision: number },
      NoteSheetMalformedError | NoteSheetFullError | NoteSheetStorageError
    >;
    /** Removes 0-based agent pages. */
    readonly deletePages: (input: {
      readonly threadId: ThreadId;
      readonly pageIndexes: ReadonlyArray<number>;
    }) => Effect.Effect<
      {
        readonly removed: number;
        readonly pageCount: number;
        readonly currentPage: number;
        readonly revision: number;
      },
      NoteSheetMalformedError | NoteSheetPageRangeError | NoteSheetStorageError
    >;
    /** Rewrites one agent page's content and makes it current. */
    readonly replacePage: (input: {
      readonly threadId: ThreadId;
      readonly pageIndex: number;
      readonly page: NotePageJson;
    }) => Effect.Effect<
      { readonly revision: number },
      NoteSheetMalformedError | NoteSheetPageRangeError | NoteSheetFullError | NoteSheetStorageError
    >;
    /** Asks every device with the thread's sheet to turn to a 0-based page; stores nothing. */
    readonly showPage: (input: {
      readonly threadId: ThreadId;
      readonly pageIndex: number;
    }) => Effect.Effect<
      { readonly pageCount: number },
      NoteSheetMalformedError | NoteSheetPageRangeError | NoteSheetStorageError
    >;
    /** What is on each page without images: titles, typed text, and stroke counts. */
    readonly summarize: (input: {
      readonly threadId: ThreadId;
    }) => Effect.Effect<NoteSheetSummary, NoteSheetMalformedError | NoteSheetStorageError>;
    /** Keeps only the latest page image a writing device showed, in memory. */
    readonly putLiveSnapshot: (input: NoteSheetPutLiveSnapshotInput) => Effect.Effect<void>;
    readonly getLiveSnapshot: (
      input: NoteSheetGetLiveSnapshotInput,
    ) => Effect.Effect<NoteSheetGetLiveSnapshotResult>;
  }
>()("t3/noteSheets/NoteSheets") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const workspaceFiles = yield* WorkspaceFileSystem.WorkspaceFileSystem;
  const remoteUi = yield* RemoteUiCommands.RemoteUiCommands;
  // One writer at a time keeps the revision check and the write together.
  const writeLock = yield* Semaphore.make(1);

  const sheetsDir = path.join(config.stateDir, "note-sheets");
  // Hex keeps any thread id a portable file name, even on case-insensitive disks.
  const sheetPath = (threadId: ThreadId) =>
    path.join(sheetsDir, `${Buffer.from(threadId, "utf8").toString("hex")}.json`);
  // Agent-made pages live apart from the user's handwriting, so an agent never edits the sheet a
  // device is writing on.
  const agentPagesPath = (threadId: ThreadId) =>
    path.join(
      config.stateDir,
      "note-sheet-agent-pages",
      `${Buffer.from(threadId, "utf8").toString("hex")}.json`,
    );
  const docPath = (threadId: ThreadId, kind: SheetKind) =>
    kind === "agent" ? agentPagesPath(threadId) : sheetPath(threadId);

  // A sibling folder, so the sheet listing never sees history files.
  const historyDir = (threadId: ThreadId) =>
    path.join(config.stateDir, "note-sheet-history", Buffer.from(threadId, "utf8").toString("hex"));

  /** Kept versions, newest first. */
  const listKept = Effect.fnUntraced(function* (threadId: ThreadId) {
    const names = yield* fileSystem.readDirectory(historyDir(threadId)).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed([])
            : Effect.fail(new NoteSheetStorageError({ threadId, operation: "read", cause })),
      }),
    );
    return names
      .flatMap((name) => {
        const match = HISTORY_FILE_NAME.exec(name);
        if (!match) return [];
        return [
          {
            name,
            revision: Number(match[1]),
            pageCount: Number(match[2]),
            savedAt: Number(match[3]),
          },
        ];
      })
      .sort((a, b) => b.revision - a.revision);
  });

  /**
   * Keeps `previous` before it is replaced: always when forced or when the save drops pages or a
   * fifth of its size, else at most every HISTORY_SPACING_MS. A failure never blocks the save.
   */
  const keepVersion = Effect.fnUntraced(
    function* (
      threadId: ThreadId,
      previous: Option.Option<typeof StoredNoteSheet.Type>,
      nextDocument: string,
      force: boolean,
    ) {
      if (Option.isNone(previous)) return;
      const prior = previous.value;
      const kept = yield* listKept(threadId);
      if (kept.some((entry) => entry.revision === prior.revision)) return;
      const priorPages = pageCountOf(prior.document);
      const savedAt = Date.parse(prior.updatedAt);
      const newest = kept[0];
      const due =
        force ||
        pageCountOf(nextDocument) < priorPages ||
        nextDocument.length < prior.document.length * 0.8 ||
        newest === undefined ||
        savedAt - newest.savedAt >= HISTORY_SPACING_MS;
      if (!due) return;
      const dir = historyDir(threadId);
      yield* fileSystem.makeDirectory(dir, { recursive: true });
      const contents = yield* encodeStoredNoteSheet(prior);
      yield* writeFileStringAtomically({
        filePath: path.join(dir, `${prior.revision}-${priorPages}-${savedAt}.json`),
        contents,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      );
      for (const stale of kept.slice(NOTE_SHEET_HISTORY_LIMIT - 1)) {
        yield* fileSystem.remove(path.join(dir, stale.name));
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("note sheet history not kept", cause)),
  );

  const readStored = Effect.fn("NoteSheets.readStored")(function* (
    threadId: ThreadId,
    kind: SheetKind = "user",
  ) {
    const raw = yield* fileSystem.readFileString(docPath(threadId, kind)).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeedNone
            : Effect.fail(new NoteSheetStorageError({ threadId, operation: "read", cause })),
      }),
    );
    if (Option.isNone(raw)) return Option.none();
    return Option.some(
      yield* decodeStoredNoteSheet(raw.value).pipe(
        Effect.mapError(
          (cause) => new NoteSheetStorageError({ threadId, operation: "decode", cause }),
        ),
      ),
    );
  });

  const writeStored = Effect.fn("NoteSheets.writeStored")(function* (
    threadId: ThreadId,
    revision: number,
    document: string,
    previous: Option.Option<typeof StoredNoteSheet.Type>,
    options: { readonly forceKeep?: boolean; readonly kind?: SheetKind } = {},
  ) {
    const kind = options.kind ?? "user";
    if (kind === "user")
      yield* keepVersion(threadId, previous, document, options.forceKeep ?? false);
    const next = { revision, updatedAt: DateTime.formatIso(yield* DateTime.now), document };
    const writeError = (cause: unknown) =>
      new NoteSheetStorageError({ threadId, operation: "write", cause });
    const contents = yield* encodeStoredNoteSheet(next).pipe(Effect.mapError(writeError));
    yield* writeFileStringAtomically({ filePath: docPath(threadId, kind), contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(writeError),
    );
    if (kind === "agent") return { revision: next.revision, updatedAt: next.updatedAt };
    yield* remoteUi.publish({
      threadId,
      command: "sheet-saved",
      revision,
      originClientId: "server",
      issuedAt: DateTime.toEpochMillis(yield* DateTime.now),
    });
    return { revision: next.revision, updatedAt: next.updatedAt };
  });

  const getKind = Effect.fnUntraced(function* (input: NoteSheetGetInput, kind: SheetKind) {
    const stored = yield* readStored(input.threadId, kind);
    return Option.match(stored, {
      onNone: () => ({ document: null, revision: 0, updatedAt: null }),
      onSome: (sheet) =>
        input.sinceRevision !== undefined && sheet.revision <= input.sinceRevision
          ? { ...sheet, document: null, unchanged: true as const }
          : sheet,
    });
  });

  const get: NoteSheets["Service"]["get"] = Effect.fn("NoteSheets.get")(function* (input) {
    return yield* getKind(input, "user");
  });

  const getAgentPages: NoteSheets["Service"]["getAgentPages"] = Effect.fn(
    "NoteSheets.getAgentPages",
  )(function* (input) {
    return yield* getKind(input, "agent");
  });

  /** Every saved sheet's thread and file time, newest first. */
  const listSheetFiles = Effect.fnUntraced(function* () {
    const listError = (cause: unknown) => new NoteSheetListError({ cause });
    const names = yield* fileSystem.readDirectory(sheetsDir).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" ? Effect.succeed([]) : Effect.fail(listError(cause)),
      }),
    );
    const files = yield* Effect.forEach(
      names.filter((name) => SHEET_FILE_NAME.test(name)),
      (name) =>
        fileSystem.stat(path.join(sheetsDir, name)).pipe(
          Effect.map((info) => ({ name, modified: Option.getOrUndefined(info.mtime) })),
          Effect.mapError(listError),
        ),
      { concurrency: 16 },
    );
    return files
      .flatMap(({ name, modified }) => (modified ? [{ name, modified }] : []))
      .sort((a, b) => b.modified.getTime() - a.modified.getTime())
      .map(({ name, modified }) => ({
        threadId: ThreadId.make(Buffer.from(name.slice(0, -5), "hex").toString("utf8")),
        updatedAt: modified.toISOString(),
      }));
  });

  const listRecent: NoteSheets["Service"]["listRecent"] = Effect.fn("NoteSheets.listRecent")(
    function* () {
      const files = yield* listSheetFiles();
      return { sheets: files.slice(0, NOTE_SHEET_RECENT_LIMIT) };
    },
  );

  const search: NoteSheets["Service"]["search"] = Effect.fn("NoteSheets.search")(function* (input) {
    const hits: Array<NoteSheetSearchResult["hits"][number]> = [];
    for (const { threadId } of yield* listSheetFiles()) {
      // One unreadable sheet must not hide the matches in all the others.
      const stored = yield* readStored(threadId).pipe(
        Effect.catchTags({ NoteSheetStorageError: () => Effect.succeedNone }),
      );
      const sheet = Option.isSome(stored) ? parseStoredSheet(stored.value.document) : null;
      const found = sheet === null ? [] : searchSheet(sheet, input.query);
      if (found.length === 0) continue;
      // A deleted chat's sheet stays on disk, and its matches must not crowd out the others.
      const thread = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError((cause) => new NoteSheetListError({ cause })));
      if (thread === null) continue;
      hits.push(...found.map((hit) => ({ threadId, ...hit })));
      if (hits.length > NOTE_SHEET_SEARCH_LIMIT) break;
    }
    return {
      hits: hits.slice(0, NOTE_SHEET_SEARCH_LIMIT),
      truncated: hits.length > NOTE_SHEET_SEARCH_LIMIT,
    };
  });

  const save: NoteSheets["Service"]["save"] = Effect.fn("NoteSheets.save")(function* (input) {
    const byteLength = Buffer.byteLength(input.document, "utf8");
    if (byteLength > NOTE_SHEET_DOCUMENT_MAX_BYTES) {
      return yield* new NoteSheetTooLargeError({
        byteLength,
        limitBytes: NOTE_SHEET_DOCUMENT_MAX_BYTES,
      });
    }
    return yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const stored = yield* readStored(input.threadId);
        const currentRevision = Option.match(stored, {
          onNone: () => 0,
          onSome: (sheet) => sheet.revision,
        });
        if (input.baseRevision !== currentRevision) {
          return yield* new NoteSheetConflictError({ threadId: input.threadId, currentRevision });
        }
        return yield* writeStored(input.threadId, currentRevision + 1, input.document, stored);
      }),
    );
  });

  const listHistory: NoteSheets["Service"]["listHistory"] = Effect.fn("NoteSheets.listHistory")(
    function* (input) {
      const kept = yield* listKept(input.threadId);
      return {
        versions: kept.map((entry) => ({
          revision: entry.revision,
          pageCount: entry.pageCount,
          savedAt: DateTime.formatIso(DateTime.makeUnsafe(entry.savedAt)),
        })),
      };
    },
  );

  const restore: NoteSheets["Service"]["restore"] = Effect.fn("NoteSheets.restore")(
    function* (input) {
      return yield* writeLock.withPermits(1)(
        Effect.gen(function* () {
          const entry = (yield* listKept(input.threadId)).find(
            (kept) => kept.revision === input.revision,
          );
          if (!entry) {
            return yield* new NoteSheetVersionNotFoundError(input);
          }
          const storageError = (operation: "read" | "decode") => (cause: unknown) =>
            new NoteSheetStorageError({ threadId: input.threadId, operation, cause });
          const raw = yield* fileSystem
            .readFileString(path.join(historyDir(input.threadId), entry.name))
            .pipe(Effect.mapError(storageError("read")));
          const version = yield* decodeStoredNoteSheet(raw).pipe(
            Effect.mapError(storageError("decode")),
          );
          const stored = yield* readStored(input.threadId);
          const revision = Option.match(stored, {
            onNone: () => 1,
            onSome: (current) => current.revision + 1,
          });
          return yield* writeStored(input.threadId, revision, version.document, stored, {
            forceKeep: true,
          });
        }),
      );
    },
  );

  const appendPages: NoteSheets["Service"]["appendPages"] = Effect.fn("NoteSheets.appendPages")(
    function* (input) {
      return yield* writeLock.withPermits(1)(
        Effect.gen(function* () {
          const stored = yield* readStored(input.threadId, "agent");
          const sheet = Option.match(stored, {
            onNone: emptyStoredSheet,
            onSome: (current) => parseStoredSheet(current.document),
          });
          if (sheet === null) {
            return yield* new NoteSheetMalformedError({ threadId: input.threadId });
          }
          const outcome = appendToSheet(sheet, input.pages, input.focus);
          if (outcome._tag === "Full") {
            return yield* new NoteSheetFullError({
              threadId: input.threadId,
              limit: outcome.limit,
            });
          }
          const revision = Option.match(stored, {
            onNone: () => 1,
            onSome: (current) => current.revision + 1,
          });
          yield* writeStored(input.threadId, revision, outcome.document, stored, {
            kind: "agent",
          });
          return {
            firstPageIndex: outcome.firstPageIndex,
            pageCount: input.pages.length,
            revision,
          };
        }),
      );
    },
  );

  const deletePages: NoteSheets["Service"]["deletePages"] = Effect.fn("NoteSheets.deletePages")(
    function* (input) {
      return yield* writeLock.withPermits(1)(
        Effect.gen(function* () {
          const stored = yield* readStored(input.threadId, "agent");
          if (Option.isNone(stored)) {
            return yield* new NoteSheetPageRangeError({ threadId: input.threadId, pageCount: 0 });
          }
          const sheet = parseStoredSheet(stored.value.document);
          if (sheet === null) {
            return yield* new NoteSheetMalformedError({ threadId: input.threadId });
          }
          const outcome = deletePagesFromSheet(sheet, input.pageIndexes);
          if (outcome._tag === "OutOfRange") {
            return yield* new NoteSheetPageRangeError({
              threadId: input.threadId,
              pageCount: outcome.pageCount,
            });
          }
          const revision = stored.value.revision + 1;
          yield* writeStored(input.threadId, revision, outcome.document, stored, {
            kind: "agent",
          });
          return {
            removed: outcome.removed,
            pageCount: outcome.pageCount,
            currentPage: outcome.current,
            revision,
          };
        }),
      );
    },
  );

  const replacePage: NoteSheets["Service"]["replacePage"] = Effect.fn("NoteSheets.replacePage")(
    function* (input) {
      return yield* writeLock.withPermits(1)(
        Effect.gen(function* () {
          const stored = yield* readStored(input.threadId, "agent");
          if (Option.isNone(stored)) {
            return yield* new NoteSheetPageRangeError({ threadId: input.threadId, pageCount: 0 });
          }
          const sheet = parseStoredSheet(stored.value.document);
          if (sheet === null) {
            return yield* new NoteSheetMalformedError({ threadId: input.threadId });
          }
          const outcome = replacePageInSheet(sheet, input.pageIndex, input.page);
          if (outcome._tag === "OutOfRange") {
            return yield* new NoteSheetPageRangeError({
              threadId: input.threadId,
              pageCount: outcome.pageCount,
            });
          }
          if (outcome._tag === "Full") {
            return yield* new NoteSheetFullError({ threadId: input.threadId, limit: "size" });
          }
          const revision = stored.value.revision + 1;
          yield* writeStored(input.threadId, revision, outcome.document, stored, {
            kind: "agent",
          });
          return { revision };
        }),
      );
    },
  );

  const summarize: NoteSheets["Service"]["summarize"] = Effect.fn("NoteSheets.summarize")(
    function* (input) {
      const stored = yield* readStored(input.threadId);
      if (Option.isNone(stored)) return summarizeSheet(emptyStoredSheet());
      const sheet = parseStoredSheet(stored.value.document);
      if (sheet === null) return yield* new NoteSheetMalformedError({ threadId: input.threadId });
      return summarizeSheet(sheet);
    },
  );

  const showPage: NoteSheets["Service"]["showPage"] = Effect.fn("NoteSheets.showPage")(
    function* (input) {
      const { pageCount } = yield* summarize({ threadId: input.threadId });
      if (!Number.isSafeInteger(input.pageIndex) || input.pageIndex < 0) {
        return yield* new NoteSheetPageRangeError({ threadId: input.threadId, pageCount });
      }
      if (input.pageIndex >= pageCount) {
        return yield* new NoteSheetPageRangeError({ threadId: input.threadId, pageCount });
      }
      yield* remoteUi.publish({
        threadId: input.threadId,
        command: "go-to-page",
        pageIndex: input.pageIndex,
        originClientId: "server",
        issuedAt: DateTime.toEpochMillis(yield* DateTime.now),
      });
      return { pageCount };
    },
  );

  const resolveWorkspaceRoot = Effect.fn("NoteSheets.resolveWorkspaceRoot")(function* (
    threadId: ThreadId,
  ) {
    const resolveError = (cause: unknown) =>
      new NoteSheetStorageError({ threadId, operation: "resolve-workspace", cause });
    const thread = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(resolveError));
    if (thread === null) return yield* new NoteSheetWorkspaceNotFoundError({ threadId });
    if (thread.worktreePath !== null) return thread.worktreePath;
    const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(resolveError));
    if (Option.isNone(project)) return yield* new NoteSheetWorkspaceNotFoundError({ threadId });
    return project.value.workspaceRoot;
  });

  const savePdf: NoteSheets["Service"]["savePdf"] = Effect.fn("NoteSheets.savePdf")(
    function* (input) {
      const stem = notePdfStem(input.fileName);
      if (stem === null) return yield* new NoteSheetPathRefusedError({});
      const base64 = input.pdfBase64.replace(/\s+/g, "");
      const estimatedLength = decodedBase64Length(base64);
      if (estimatedLength > NOTE_SHEET_PDF_MAX_BYTES) {
        return yield* new NoteSheetTooLargeError({
          byteLength: estimatedLength,
          limitBytes: NOTE_SHEET_PDF_MAX_BYTES,
        });
      }
      if (base64.length % 4 !== 0 || !BASE64.test(base64)) {
        return yield* new NoteSheetInvalidPdfError({});
      }
      const bytes = Buffer.from(base64, "base64");
      if (bytes.subarray(0, PDF_MAGIC.length).toString("latin1") !== PDF_MAGIC) {
        return yield* new NoteSheetInvalidPdfError({});
      }

      const workspaceRoot = yield* resolveWorkspaceRoot(input.threadId);
      const refused = (cause: unknown) => Effect.fail(new NoteSheetPathRefusedError({ cause }));
      const written = yield* workspaceFiles
        .writeFile({ cwd: workspaceRoot, relativePath: `notes/${stem}.pdf`, contents: bytes })
        .pipe(
          Effect.catchTags({
            WorkspaceFilePathEscapeError: refused,
            WorkspacePathOutsideRootError: refused,
            WorkspacePathNotFileError: refused,
            UnknownWorkspaceError: () =>
              Effect.fail(new NoteSheetWorkspaceNotFoundError({ threadId: input.threadId })),
            WorkspaceFileSystemOperationError: (cause) =>
              Effect.fail(
                new NoteSheetStorageError({ threadId: input.threadId, operation: "write", cause }),
              ),
            WorkspaceBinaryFileError: (cause) =>
              Effect.fail(
                new NoteSheetStorageError({ threadId: input.threadId, operation: "write", cause }),
              ),
          }),
        );
      return { path: written.relativePath };
    },
  );

  const liveSnapshots = new Map<
    ThreadId,
    {
      readonly pageIndex: number;
      readonly device: string;
      readonly pngBase64: string;
      readonly at: number;
    }
  >();

  const putLiveSnapshot: NoteSheets["Service"]["putLiveSnapshot"] = Effect.fn(
    "NoteSheets.putLiveSnapshot",
  )(function* (input) {
    const at = yield* Clock.currentTimeMillis;
    liveSnapshots.set(input.threadId, {
      pageIndex: input.pageIndex,
      device: input.device,
      pngBase64: input.pngBase64,
      at,
    });
  });

  const getLiveSnapshot: NoteSheets["Service"]["getLiveSnapshot"] = Effect.fn(
    "NoteSheets.getLiveSnapshot",
  )(function* (input) {
    const stored = liveSnapshots.get(input.threadId);
    if (!stored) return { snapshot: null };
    const now = yield* Clock.currentTimeMillis;
    const { at, ...rest } = stored;
    return { snapshot: { ...rest, ageMs: Math.max(0, now - at) } };
  });

  return NoteSheets.of({
    putLiveSnapshot,
    getLiveSnapshot,
    get,
    listRecent,
    search,
    save,
    listHistory,
    restore,
    getAgentPages,
    savePdf,
    appendPages,
    deletePages,
    replacePage,
    showPage,
    summarize,
  });
});

export const layer = Layer.effect(NoteSheets, make);
