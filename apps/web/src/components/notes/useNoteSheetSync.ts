import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import type { AtomRegistry } from "effect/reactivity";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  noteSheetMaySend,
  refreshNoteSheetServerCopy,
  refreshNoteSheetServerCopyNow,
} from "./noteSheetPageSource";
import {
  noteSheetGet,
  noteSheetGetLiveSnapshot,
  noteSheetKeepCopy,
  noteSheetPutLiveSnapshot,
  noteSheetRecent,
  noteSheetSave,
  noteSheetSavePdf,
} from "../../state/noteSheets";
import {
  bytesToBase64,
  initialSyncState,
  type NoteSheetSyncState,
  onLocalEdit,
  onSaveOk,
  onServerLoaded,
  onViewChange,
  parseSyncMeta,
  shouldPush,
} from "./noteSheetSync.logic";
import { isSheetWriterDevice } from "./liveSnapshot.logic";
import { type UnsavedNoteInk, unsavedNoteInk } from "./noteSheetUnsaved";

export type NoteSheetSyncStatus =
  | "not-saved"
  | "local-only"
  | "syncing"
  | "synced"
  | "offline"
  | "no-permission";

const QUIET = { reportFailure: false, reportDefect: false } as const;

const metaKey = (threadKey: string) => `kotrai:note-sheet-sync:v1:${threadKey}`;

function readMeta(threadKey: string) {
  try {
    return parseSyncMeta(window.localStorage.getItem(metaKey(threadKey)));
  } catch {
    return null;
  }
}

function writeMeta(
  threadKey: string,
  state: NoteSheetSyncState,
  erased: ReadonlyArray<string>,
): void {
  try {
    window.localStorage.setItem(
      metaKey(threadKey),
      JSON.stringify({ baseRevision: state.baseRevision, dirty: state.localDirty, erased }),
    );
  } catch {
    // Storage full or blocked: sync still works for this session.
  }
}

type Failure = "conflict" | "offline" | "denied" | "failed";

const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000];
/** Ink with no confirmed save for this long says "Not saved", even while a request still hangs. */
const UNSAVED_WARNING_MS = 8_000;
/** A request lost with a dropped socket never answers; past this, sync stops waiting and retries. */
const REQUEST_TIMEOUT_MS = 20_000;
const NO_ANSWER = "no-answer";

function answerWithin<A>(request: Promise<A>): Promise<A | typeof NO_ANSWER> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(NO_ANSWER), REQUEST_TIMEOUT_MS);
    void request.then((value) => {
      window.clearTimeout(timer);
      resolve(value);
    });
  });
}

function classifyFailure(cause: unknown): Failure {
  const tag =
    cause !== null && typeof cause === "object" && "_tag" in cause ? cause._tag : undefined;
  if (tag === "NoteSheetConflictError") return "conflict";
  if (tag === "EnvironmentRpcUnavailableError") return "offline";
  if (tag === "EnvironmentAuthorizationError" || tag === "NoteSheetReadOnlyDeviceError") {
    return "denied";
  }
  return "failed";
}

/** One thread's sync loop, outside React so its steps can call each other. */
export function createSyncEngine(config: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
  readonly initialDoc: string | null;
  readonly onRemoteDocument: (document: string) => void;
  readonly onStatus: (status: NoteSheetSyncStatus) => void;
  readonly takePendingDocument: () => string | null | undefined;
  /** The first request for the server copy has finished, whether or not it worked. */
  readonly onFirstLoad: () => void;
  /** A pen or touch gesture is in progress; a remote sheet then waits, or it would drop the stroke. */
  readonly gestureActive: () => boolean;
  /** Hashes of ink this device erased since the last call; they belong to the next document taken. */
  readonly takeErased: () => ReadonlyArray<string>;
  /** False on every device but the iPad: it then only loads the sheet and never saves. */
  readonly canWrite: boolean;
  /** This device's copy of ink the server has not confirmed yet. */
  readonly unsaved: UnsavedNoteInk;
}) {
  const { environmentId, threadId } = config.threadRef;
  const meta = readMeta(config.threadKey);
  let state: NoteSheetSyncState = initialSyncState(config.initialDoc, meta);
  // A read-only device drops any unsaved local change, so the server's copy always wins there.
  if (!config.canWrite) state = { ...state, localDirty: false };
  let disposed = false;
  let loaded = false;
  let inFlight = false;
  let reloadQueued = false;
  // Announced while this device's own save is in flight; that save may be the one announced.
  let sending = false;
  let announcedWhileSending = 0;
  let lastPushAt: number | null = null;
  let timer: number | null = null;
  // Check asked to save while a request was in flight; the next push skips the throttle.
  let flushNext = false;
  // Erased ink by hash, tagged with the hand-off that carried it; a save clears what it covered.
  // Hashes kept from before a reload belong to the stored document, hand-off 0.
  const erased = new Map<string, number>((meta?.erased ?? []).map((hash) => [hash, 0]));
  let handOff = 0;
  const takeErased = () => {
    const taken = config.takeErased();
    handOff += 1;
    if (taken.length === 0) return;
    for (const hash of taken) erased.set(hash, handOff);
    writeMeta(config.threadKey, state, [...erased.keys()]);
  };
  let trouble: Failure | null = null;
  let retryTimer: number | null = null;
  let retries = 0;
  // When this device's oldest unconfirmed ink was drawn, or since the last save that went through.
  let unsavedSince: number | null = null;
  let unsavedTimer: number | null = null;
  // A load asked for or answered while the pen was down; it runs again on pen-up.
  let waitingForPen = false;
  // Callers of `fresh` wait for a load that starts after they asked, not one already in flight.
  let waitingForNextLoad: Array<() => void> = [];
  let waitingForThisLoad: Array<() => void> = [];
  const settleLoad = () => {
    for (const resolve of waitingForThisLoad) resolve();
    waitingForThisLoad = [];
  };

  const report = () => {
    if (disposed) return;
    if (!state.localDirty) {
      unsavedSince = null;
      if (unsavedTimer !== null) window.clearTimeout(unsavedTimer);
      unsavedTimer = null;
    } else if (unsavedSince === null) {
      unsavedSince = Date.now();
      unsavedTimer = window.setTimeout(() => {
        unsavedTimer = null;
        report();
      }, UNSAVED_WARNING_MS);
    }
    const overdue = unsavedSince !== null && Date.now() - unsavedSince >= UNSAVED_WARNING_MS;
    if (trouble === "denied") config.onStatus("no-permission");
    // Unconfirmed ink outranks the reason, so the sheet never looks saved when it is not.
    else if (state.localDirty && (trouble !== null || overdue)) config.onStatus("not-saved");
    else if (trouble === "offline") config.onStatus("offline");
    else if (trouble !== null) config.onStatus("local-only");
    else config.onStatus(inFlight || !loaded || state.localDirty ? "syncing" : "synced");
  };

  // Until the device copy has been read back, writing it could erase ink kept by an earlier visit.
  let recovering = config.canWrite;
  let unsavedWritten: string | null | undefined;
  const keepUnsaved = () => {
    // A viewer has no ink of its own, and a closed engine may race the one that replaced it.
    if (recovering || disposed || !config.canWrite) return;
    // Ink too large to write down keeps the last copy that was written.
    const next = state.localDirty ? state.localDoc : null;
    if (next === unsavedWritten || (state.localDirty && next === null)) return;
    unsavedWritten = next;
    config.unsaved.write(next);
  };

  const commit = (next: NoteSheetSyncState) => {
    state = next;
    writeMeta(config.threadKey, next, [...erased.keys()]);
    keepUnsaved();
  };

  let recovery: Promise<void> | null = null;
  /** Ink a reload left only in the device copy comes back as this device's own unsaved edit. */
  const recoverUnsaved = () =>
    (recovery ??= recovering
      ? config.unsaved.read().then(
          (kept) => {
            if (disposed) return;
            recovering = false;
            if (kept === null || kept === state.localDoc) return keepUnsaved();
            commit(onLocalEdit(state, kept));
            config.onRemoteDocument(kept);
          },
          // Unreadable: leave the stored copy alone for this visit rather than overwrite it blind.
          () => undefined,
        )
      : Promise.resolve());

  const clearTimer = () => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  /** Records a failed request; returns the error when it was a save conflict, otherwise null. */
  /** A failed save or load tries again on its own: reload rebases this device's ink, then saves. */
  const scheduleRetry = () => {
    if (disposed || retryTimer !== null) return;
    const ms = RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]!;
    retries += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      void reload();
    }, ms);
  };

  const recovered = () => {
    trouble = null;
    retries = 0;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    retryTimer = null;
  };

  /** A request that never answered or was cut off: retry, which rebases this device's ink first. */
  const unanswered = () => {
    trouble ??= "offline";
    scheduleRetry();
    report();
  };

  const failed = (result: { readonly cause: Cause.Cause<unknown> }): unknown => {
    const cause = squashAtomCommandFailure(result);
    const failure = classifyFailure(cause);
    if (failure !== "conflict") trouble = failure;
    if (failure === "offline" || failure === "failed") scheduleRetry();
    report();
    return failure === "conflict" ? cause : null;
  };

  /** Takes an edit the sheet has not handed over yet, so a load merges it instead of losing it. */
  const takePending = () => {
    const pending = config.takePendingDocument();
    // Erasures not yet in a written document wait for the edit that carries them.
    if (pending === undefined) return;
    takeErased();
    const next = config.canWrite ? onLocalEdit(state, pending) : onViewChange(state, pending);
    if (next !== state) commit(next);
  };

  async function reload(): Promise<void> {
    if (disposed) return;
    takePending();
    if (config.gestureActive()) {
      waitingForPen = true;
      return;
    }
    if (inFlight) {
      reloadQueued = true;
      return;
    }
    inFlight = true;
    reloadQueued = false;
    waitingForThisLoad = waitingForNextLoad;
    waitingForNextLoad = [];
    report();
    await recoverUnsaved();
    const result = await answerWithin(
      runAtomCommand(config.registry, noteSheetGet, { environmentId, input: { threadId } }, QUIET),
    );
    inFlight = false;
    if (disposed) return settleLoad();
    if (result === NO_ANSWER || result._tag === "Failure") {
      if (result !== NO_ANSWER && isAtomCommandInterrupted(result)) unanswered();
      else {
        if (result === NO_ANSWER) unanswered();
        else failed(result);
        config.onFirstLoad();
      }
      settleLoad();
      if (reloadQueued) void reload();
      return;
    }
    if (config.gestureActive()) {
      // Applying now would replace the sheet under the stroke being drawn; load again on pen-up.
      waitingForNextLoad = [...waitingForThisLoad, ...waitingForNextLoad];
      waitingForThisLoad = [];
      waitingForPen = true;
      report();
      return;
    }
    // Ink drawn while the load was in flight joins the merge too.
    takePending();
    const loadedOutcome = onServerLoaded(
      config.canWrite ? state : { ...state, localDirty: false },
      result.value,
    );
    // A read-only device never has anything to save, whatever the load decided.
    const outcome = config.canWrite
      ? loadedOutcome
      : { ...loadedOutcome, state: { ...loadedOutcome.state, localDirty: false } };
    commit(outcome.state);
    loaded = true;
    // A merge too large to store holds this device's ink here instead of overwriting the server.
    if (outcome.state.blockedRevision !== undefined) trouble = "failed";
    // With ink still to save, only a save that goes through ends the trouble and its backoff.
    else if (!state.localDirty) recovered();
    if (outcome.decision.kind !== "keep") config.onRemoteDocument(outcome.decision.document);
    config.onFirstLoad();
    settleLoad();
    // A reload asked for while this one was in flight may be for a newer revision.
    if (reloadQueued) return void reload();
    push(false);
  }

  function push(flush: boolean): void {
    if (!config.canWrite || !loaded || inFlight) return report();
    const decision = shouldPush(state, Date.now(), lastPushAt, flush || flushNext);
    if (decision.kind === "idle") {
      flushNext = false;
      return report();
    }
    if (decision.kind === "wait") {
      timer ??= window.setTimeout(() => {
        timer = null;
        push(false);
      }, decision.ms);
      return report();
    }
    clearTimer();
    flushNext = false;
    void send();
  }

  async function send(): Promise<void> {
    if (!config.canWrite) return;
    const pushed = state.localDoc;
    if (pushed === null) return;
    const covered = handOff;
    inFlight = true;
    sending = true;
    announcedWhileSending = 0;
    lastPushAt = Date.now();
    report();
    const result = await answerWithin(
      runAtomCommand(
        config.registry,
        noteSheetSave,
        {
          environmentId,
          input: {
            threadId,
            document: pushed,
            baseRevision: state.baseRevision,
            erased: [...erased.keys()],
          },
        },
        QUIET,
      ),
    );
    inFlight = false;
    sending = false;
    if (result === NO_ANSWER) {
      if (disposed) return;
      unanswered();
      if (reloadQueued) void reload();
      return;
    }
    if (result._tag === "Success") {
      // A sheet's first save is what puts it in the side panel's recent notes.
      if (state.baseRevision === 0) {
        config.registry.refresh(noteSheetRecent({ environmentId, input: {} }));
      }
      // Recorded even after dispose, so the stored dirty flag matches what the server has.
      commit(onSaveOk(state, { revision: result.value.revision, pushed }));
      for (const [hash, at] of erased) if (at <= covered) erased.delete(hash);
      writeMeta(config.threadKey, state, [...erased.keys()]);
      // The server kept ink this save left out without erasing it; load it back.
      if ((result.value.keptEntries ?? 0) > 0) reloadQueued = true;
      recovered();
      // Ink drawn while this save was in flight starts its own wait.
      unsavedSince = null;
      if (unsavedTimer !== null) window.clearTimeout(unsavedTimer);
      unsavedTimer = null;
      if (disposed) return;
      if (announcedWhileSending > result.value.revision) reloadQueued = true;
      if (reloadQueued) return void reload();
      return push(false);
    }
    if (disposed) return;
    if (announcedWhileSending > state.baseRevision) reloadQueued = true;
    const interrupted = isAtomCommandInterrupted(result);
    if (interrupted) unanswered();
    const conflict = interrupted ? null : failed(result);
    if (conflict === null) {
      if (reloadQueued) void reload();
      return;
    }
    // Another device saved first: load it, merge this device's ink onto it, and save again.
    // A conflict that keeps coming back waits out the backoff instead of looping.
    if (retries === 0) {
      retries = 1;
      void reload();
    } else scheduleRetry();
  }

  return {
    reload: () => void reload(),
    penUp: () => {
      if (!waitingForPen) return;
      waitingForPen = false;
      void reload();
    },
    /**
     * The Sync button: saves pending ink now, then loads the server's newest sheet and applies it.
     * Resolves with the trouble left afterwards, or null when both worked.
     */
    syncNow: async (): Promise<Failure | null> => {
      takePending();
      if (loaded && !inFlight && state.localDirty && state.localDoc !== null) {
        clearTimer();
        await send();
      }
      await new Promise<void>((resolve) => {
        waitingForNextLoad.push(resolve);
        void reload();
      });
      // A merge leaves this device's ink to push; send it now and report its outcome.
      takePending();
      if (loaded && !inFlight && state.localDirty && state.localDoc !== null) {
        clearTimer();
        await send();
      }
      return trouble;
    },
    /** Check: sends pending ink to the server without loading, so the sheet on screen stays. */
    save: async (): Promise<void> => {
      takePending();
      if (inFlight) flushNext = true;
      if (!loaded || inFlight || !state.localDirty || state.localDoc === null) return push(true);
      clearTimer();
      await send();
    },
    savedElsewhere: (revision: number) => {
      if (sending) announcedWhileSending = Math.max(announcedWhileSending, revision);
      else if (revision > state.baseRevision) void reload();
    },
    /** Resolves once a load that started after this call settles (or the engine is disposed). */
    fresh: () =>
      new Promise<void>((resolve) => {
        waitingForNextLoad.push(resolve);
        void reload();
      }),
    edit: (document: string | null) => {
      takeErased();
      // Every change on the iPad saves: a one-shot edit mark could be taken by an older document.
      const next = config.canWrite ? onLocalEdit(state, document) : onViewChange(state, document);
      if (next === state) return;
      commit(next);
      push(false);
    },
    flush: () => {
      takePending();
      push(true);
    },
    syncPoint: () => ({ revision: state.baseRevision, dirty: state.localDirty }),
    dispose: () => {
      takePending();
      push(true);
      clearTimer();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (unsavedTimer !== null) window.clearTimeout(unsavedTimer);
      disposed = true;
      for (const resolve of [...waitingForThisLoad, ...waitingForNextLoad]) resolve();
      waitingForThisLoad = [];
      waitingForNextLoad = [];
    },
  };
}

type SyncEngine = ReturnType<typeof createSyncEngine>;

const openEngines = new Map<string, SyncEngine>();

/**
 * Another device (or an agent) stored `revision` of the thread's sheet: an open copy behind it
 * reloads, and without one the send path's server copy is refreshed.
 */
export function noteSheetSavedElsewhere(threadRef: ScopedThreadRef, revision: number): void {
  const engine = openEngines.get(scopedThreadKey(threadRef));
  if (!engine) return prefetchNoteSheetForSend(threadRef);
  engine.savedElsewhere(revision);
}

/**
 * Keeps one thread's note sheet in step with the server. localStorage stays the source of truth:
 * without permission or a connection this does nothing and the sheet stays local.
 */
export function useNoteSheetSync(options: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
  /** The current sheet as `serializeSheet` writes it; null when it is too large to store. */
  readonly serialized: string | null;
  /** The server or a merge produced a new working copy; replace the sheet with `parseSheet(document)`. */
  readonly onRemoteDocument: (document: string) => void;
  /** Writes and returns a local save that is still deferred; undefined when none is. */
  readonly takePendingDocument: () => string | null | undefined;
  readonly gestureActive: () => boolean;
  readonly takeErased: () => ReadonlyArray<string>;
}): {
  readonly status: NoteSheetSyncStatus;
  readonly loadSettled: boolean;
  readonly reload: () => void;
  /** Loads the server's newest sheet; resolves once it is applied, failed, or `timeoutMs` passed. */
  readonly fresh: (timeoutMs: number) => Promise<void>;
  /** Saves pending ink and never loads; resolves once saved, failed, or `timeoutMs` passed. */
  readonly save: (timeoutMs: number) => Promise<void>;
  /** Saves pending ink, then loads and applies the newest sheet. */
  readonly syncNow: (timeoutMs: number) => Promise<"synced" | "failed" | "offline" | "timeout">;
  /** The pen lifted; runs a load that waited for it. */
  readonly penUp: () => void;
  /** The server revision the sheet builds on; null while it does not sync. */
  readonly syncPoint: () => { readonly revision: number; readonly dirty: boolean } | null;
} {
  const { threadKey, serialized } = options;
  const { environmentId, threadId } = options.threadRef;
  const registry = useContext(RegistryContext);
  const canSync = useAtomValue(noteSheetSave.permissionAtom(environmentId));
  const [status, setStatus] = useState<NoteSheetSyncStatus>("syncing");
  const [firstLoadDone, setFirstLoadDone] = useState(false);
  const engineRef = useRef<SyncEngine | null>(null);
  const [syncPoint] = useState(() => () => engineRef.current?.syncPoint() ?? null);
  const onRemoteDocument = useEffectEvent((document: string) => options.onRemoteDocument(document));
  const currentDocument = useEffectEvent(() => serialized);
  const takePendingDocument = useEffectEvent(() => options.takePendingDocument());
  const gestureActive = useEffectEvent(() => options.gestureActive());
  const takeErased = useEffectEvent(() => options.takeErased());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the server sync loop for this thread, and flushes on hide and reloads on return so other devices' ink shows up
  useEffect(() => {
    if (!canSync) return;
    const engine = createSyncEngine({
      registry,
      threadRef: { environmentId, threadId },
      threadKey,
      initialDoc: currentDocument(),
      onRemoteDocument,
      onStatus: setStatus,
      onFirstLoad: () => setFirstLoadDone(true),
      takePendingDocument,
      gestureActive,
      takeErased,
      canWrite: isSheetWriterDevice(navigator.userAgent, navigator.maxTouchPoints),
      unsaved: unsavedNoteInk(threadKey),
    });
    engineRef.current = engine;
    openEngines.set(threadKey, engine);
    engine.reload();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") engine.flush();
      else engine.reload();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", engine.flush);
    window.addEventListener("online", engine.reload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", engine.flush);
      window.removeEventListener("online", engine.reload);
      if (openEngines.get(threadKey) === engine) openEngines.delete(threadKey);
      engineRef.current = null;
      engine.dispose();
    };
  }, [canSync, registry, environmentId, threadId, threadKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- local edits go to the server, an external system, on a throttle
  useEffect(() => {
    engineRef.current?.edit(serialized);
  }, [serialized]);

  return {
    status: canSync ? status : "no-permission",
    loadSettled: !canSync || firstLoadDone,
    reload: () => engineRef.current?.reload(),
    fresh: (timeoutMs) => {
      const engine = engineRef.current;
      if (!engine) return Promise.resolve();
      return Promise.race([
        engine.fresh(),
        new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
      ]);
    },
    save: (timeoutMs) => {
      const engine = engineRef.current;
      if (!engine) return Promise.resolve();
      return Promise.race([
        engine.save(),
        new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
      ]);
    },
    syncNow: (timeoutMs) => {
      const engine = engineRef.current;
      if (!engine) return Promise.resolve("failed");
      return Promise.race([
        engine
          .syncNow()
          .then((trouble) =>
            trouble === null ? ("synced" as const) : trouble === "offline" ? "offline" : "failed",
          ),
        new Promise<"timeout">((resolve) => window.setTimeout(() => resolve("timeout"), timeoutMs)),
      ]);
    },
    penUp: () => engineRef.current?.penUp(),
    syncPoint,
  };
}

const PREFETCH_INTERVAL_MS = 1_500;
const prefetchTimers = new Map<string, number>();
const lastPrefetchAt = new Map<string, number>();

const fetchServerSheet = (threadRef: ScopedThreadRef) => (sinceRevision: number | undefined) =>
  runAtomCommand(
    appAtomRegistry,
    noteSheetGet,
    {
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        ...(sinceRevision === undefined ? {} : { sinceRevision }),
      },
    },
    QUIET,
  ).then((result) => (result._tag === "Success" ? result.value : null));

/**
 * While the user types, keeps the thread's server sheet fresh for the send path, so a page drawn
 * on another device rides along without the send waiting: one request per interval at most, and
 * one more after the last keystroke.
 */
export function prefetchNoteSheetForSend(threadRef: ScopedThreadRef): void {
  const threadKey = scopedThreadKey(threadRef);
  if (prefetchTimers.has(threadKey)) return;
  const since = Date.now() - (lastPrefetchAt.get(threadKey) ?? Number.NEGATIVE_INFINITY);
  const timer = window.setTimeout(
    () => {
      prefetchTimers.delete(threadKey);
      lastPrefetchAt.set(threadKey, Date.now());
      void refreshNoteSheetServerCopy(threadKey, fetchServerSheet(threadRef));
    },
    Math.max(0, PREFETCH_INTERVAL_MS - since),
  );
  prefetchTimers.set(threadKey, timer);
}

/**
 * Before a send that may carry a note page: fetches the newest saved sheet so the page is the one
 * the other device last saved, giving up after `timeoutMs` and using the copy already here.
 */
export function freshNoteSheetForSend(
  threadRef: ScopedThreadRef,
  timeoutMs: number,
): Promise<void> {
  const threadKey = scopedThreadKey(threadRef);
  if (!noteSheetMaySend(threadKey)) return Promise.resolve();
  // Never rejects: a send waits on this and must go out with the copy it has.
  return Promise.race([
    refreshNoteSheetServerCopyNow(threadKey, fetchServerSheet(threadRef)).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

/** Sends the page this device shows, so Check on another device attaches exactly it. */
export async function putNoteSheetLiveSnapshot(
  threadRef: ScopedThreadRef,
  pageIndex: number,
  device: string,
  file: Blob,
): Promise<void> {
  const pngBase64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  await runAtomCommand(
    appAtomRegistry,
    noteSheetPutLiveSnapshot,
    {
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, pageIndex, device, pngBase64 },
    },
    QUIET,
  );
}

/** The latest page a writing device showed, as a PNG file; null on no answer within `timeoutMs`. */
export function fetchNoteSheetLiveSnapshot(
  threadRef: ScopedThreadRef,
  timeoutMs: number,
): Promise<{ pageIndex: number; device: string; ageMs: number; png: Blob } | null> {
  const fetched = runAtomCommand(
    appAtomRegistry,
    noteSheetGetLiveSnapshot,
    { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId } },
    QUIET,
  )
    .then((result) => {
      const snapshot = result._tag === "Success" ? result.value.snapshot : null;
      if (!snapshot) return null;
      const binary = atob(snapshot.pngBase64);
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const { pngBase64: _, ...info } = snapshot;
      return { ...info, png: new Blob([bytes], { type: "image/png" }) };
    })
    .catch(() => null);
  return Promise.race([
    fetched,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

/** Keeps a never-overwritten copy of the sheet on the server; null when none was kept in time. */
export function keepNoteSheetCopy(
  threadRef: ScopedThreadRef,
  timeoutMs: number,
): Promise<string | null> {
  const kept = runAtomCommand(
    appAtomRegistry,
    noteSheetKeepCopy,
    {
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, reason: "check" },
    },
    QUIET,
  )
    .then((result) => (result._tag === "Success" ? result.value.copyId : null))
    .catch(() => null);
  return Promise.race([
    kept,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

export type SaveNoteSheetPdfResult =
  | { readonly saved: true; readonly path: string }
  | { readonly saved: false; readonly message: string };

/** Writes the PDF to `notes/` in the thread's project folder. Gate it on `noteSheetSavePdf.permissionAtom`. */
export async function saveNoteSheetPdfToProject(input: {
  readonly threadRef: ScopedThreadRef;
  readonly fileName: string;
  readonly bytes: Uint8Array;
}): Promise<SaveNoteSheetPdfResult> {
  const result = await runAtomCommand(
    appAtomRegistry,
    noteSheetSavePdf,
    {
      environmentId: input.threadRef.environmentId,
      input: {
        threadId: input.threadRef.threadId,
        fileName: input.fileName,
        pdfBase64: bytesToBase64(input.bytes),
      },
    },
    QUIET,
  );
  if (result._tag === "Success") return { saved: true, path: result.value.path };
  const cause = squashAtomCommandFailure(result);
  return {
    saved: false,
    message: cause instanceof Error ? cause.message : "Couldn't save the PDF to the project.",
  };
}
