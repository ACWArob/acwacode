import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import {
  type NoteSheetPagesReference,
  noteSheetPagesFromToolItem,
} from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { useEffect, useSyncExternalStore } from "react";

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

const watches = new Map<string, NoteSheetAgentWatch>();

/** The 0-based agent page to open on; a new object for each request, so a repeat reloads. */
export interface AgentPagesViewRequest {
  readonly pageIndex: number;
}

const viewRequests = new Map<string, AgentPagesViewRequest>();
const viewListeners = new Set<() => void>();
const publishView = () => {
  for (const listener of viewListeners) listener();
};

/** Opens the agent pages view of `threadKey`'s sheet on `pageIndex`; the sheet itself is untouched. */
export function requestAgentPagesView(threadKey: string, pageIndex: number): void {
  viewRequests.set(threadKey, { pageIndex });
  publishView();
}

export function closeAgentPagesView(threadKey: string): void {
  if (!viewRequests.delete(threadKey)) return;
  publishView();
}

export function useAgentPagesView(threadKey: string): AgentPagesViewRequest | null {
  const read = () => viewRequests.get(threadKey) ?? null;
  return useSyncExternalStore(
    (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    read,
    read,
  );
}

// Pen devices keep writing undisturbed; agent pages open by themselves only where a mouse is used.
const opensByItself = () => window.matchMedia("(pointer: fine)").matches;

function showAgentPages(threadRef: ScopedThreadRef, pageIndex: number): void {
  if (!opensByItself()) return;
  requestAgentPagesView(scopedThreadKey(threadRef), pageIndex);
  useRightPanelStore.getState().revealNotes(threadRef);
}

/** Opens the agent pages view when an agent in this thread adds pages. */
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
    const latest = new Map<string, number>();
    for (const entry of pages) latest.set(entry.threadId, entry.firstPageIndex);
    for (const [target, pageIndex] of latest) {
      showAgentPages({ environmentId, threadId: ThreadId.make(target) }, pageIndex);
    }
  }, [environmentId, threadId, loaded, rows]);
}
