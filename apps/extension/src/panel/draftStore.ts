/** The user's edits to a chat's draft, and what of it they started, kept across reopening. */
import type { Draft } from "./draft.ts";

export interface SavedDraft {
  readonly draft: Draft;
  /** Rows that started. */
  readonly started: ReadonlyArray<string>;
}

const INDEX = "drafts";
const MAX_DRAFTS = 200;
const keyOf = (id: string) => `draft:${id}`;

export const loadDraft = async (id: string) =>
  (await chrome.storage.local.get(keyOf(id)))[keyOf(id)] as SavedDraft | undefined;

export async function saveDraft(saved: SavedDraft) {
  const { id } = saved.draft;
  await chrome.storage.local.set({ [keyOf(id)]: saved });
  const ids = ((await chrome.storage.local.get(INDEX))[INDEX] as Array<string> | undefined) ?? [];
  if (ids.at(-1) === id) return;
  const next = [...ids.filter((each) => each !== id), id];
  await chrome.storage.local.set({ [INDEX]: next.slice(-MAX_DRAFTS) });
  await chrome.storage.local.remove(next.slice(0, -MAX_DRAFTS).map(keyOf));
}

/** Edits made in the Plan view to a draft from a chat, so its card never holds an older copy. */
export async function saveEdits(draft: Draft) {
  const stored = await loadDraft(draft.id);
  if (stored) await saveDraft({ ...stored, draft });
}

export function onDraftChange(id: string, listener: (saved: SavedDraft) => void) {
  const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    const next = area === "local" ? changes[keyOf(id)]?.newValue : undefined;
    if (next) listener(next as SavedDraft);
  };
  chrome.storage.onChanged.addListener(changed);
  return () => chrome.storage.onChanged.removeListener(changed);
}
