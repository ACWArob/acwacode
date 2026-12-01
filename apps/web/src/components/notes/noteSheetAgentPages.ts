import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import {
  type NoteSheetPagesReference,
  noteSheetPagesFromToolItem,
} from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { useEffect } from "react";

import { useRightPanelStore } from "../../rightPanelStore";

interface NoteSheetAgentWatch {
  /** Completed tool items already looked at, so each is parsed and acted on once. */
  readonly seen: ReadonlySet<string>;
  /** Newest completion when the thread was first loaded; older items are history, not news. */
  readonly baselineAt: number;
}

/**
 * Note-sheet pages added by tool items that completed since `watch`. Without a watch the items
 * become the baseline and nothing is fresh, so opening a thread never replays old calls.
 */
export function detectNoteSheetAgentPages(
  watch: NoteSheetAgentWatch | undefined,
  rows: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>,
): { readonly watch: NoteSheetAgentWatch; readonly pages: ReadonlyArray<NoteSheetPagesReference> } {
  let seen: Set<string> | null = null;
  let newest = watch?.baselineAt ?? Number.NEGATIVE_INFINITY;
  const pages: NoteSheetPagesReference[] = [];
  for (const { item } of rows) {
    if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
    if (watch?.seen.has(item.id)) continue;
    seen ??= new Set(watch?.seen);
    seen.add(item.id);
    const completedAt = DateTime.toEpochMillis(item.updatedAt);
    if (watch === undefined) {
      newest = Math.max(newest, completedAt);
      continue;
    }
    if (completedAt <= watch.baselineAt) continue;
    const added = noteSheetPagesFromToolItem(item);
    if (added !== undefined) pages.push(added);
  }
  if (seen === null && watch !== undefined) return { watch, pages };
  return { watch: { seen: seen ?? new Set(), baselineAt: newest }, pages };
}

/** Reloads from the server and opens on the agent's pages once it loads `revision` or later. */
type Reload = (revision: number) => void;

const reloaders = new Map<string, Reload>();
/** Sheets that were not mounted when an agent added pages, with the revision to land on. */
const pendingReloads = new Map<string, number>();
const watches = new Map<string, NoteSheetAgentWatch>();

/** The open sheet for `threadKey` registers how to reload from the server after an agent's write. */
export function registerNoteSheetAgentReload(threadKey: string, reload: Reload): () => void {
  reloaders.set(threadKey, reload);
  const pending = pendingReloads.get(threadKey);
  if (pending !== undefined) {
    pendingReloads.delete(threadKey);
    reload(pending);
  }
  return () => {
    if (reloaders.get(threadKey) === reload) reloaders.delete(threadKey);
  };
}

function showAgentPages(threadRef: ScopedThreadRef, revision: number): void {
  const threadKey = scopedThreadKey(threadRef);
  const reload = reloaders.get(threadKey);
  if (reload) reload(revision);
  else pendingReloads.set(threadKey, Math.max(pendingReloads.get(threadKey) ?? 0, revision));
  useRightPanelStore.getState().revealNotes(threadRef);
}

/** Reloads and reveals the note sheet when an agent in this thread adds pages to it. */
export function useNoteSheetAgentPages(
  threadRef: ScopedThreadRef | null,
  loaded: boolean,
  rows: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>,
): void {
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the note sheet and right panel, outside React, when a tool call completes
  useEffect(() => {
    if (environmentId === null || threadId === null || !loaded) return;
    const threadKey = scopedThreadKey({ environmentId, threadId });
    const { watch, pages } = detectNoteSheetAgentPages(watches.get(threadKey), rows);
    watches.set(threadKey, watch);
    const revisions = new Map<string, number>();
    for (const entry of pages) {
      revisions.set(entry.threadId, Math.max(revisions.get(entry.threadId) ?? 0, entry.revision));
    }
    for (const [target, revision] of revisions) {
      showAgentPages({ environmentId, threadId: ThreadId.make(target) }, revision);
    }
  }, [environmentId, threadId, loaded, rows]);
}
