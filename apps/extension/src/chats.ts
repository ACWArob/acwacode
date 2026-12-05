/**
 * The threads the Chat view started or wrote to, so Stop all and the needs-you pings cover them
 * like tasks.
 */
import type { ThreadId } from "@t3tools/contracts";

const KEY = "chats";
const MAX_CHATS = 100;

export const loadChats = async () =>
  ((await chrome.storage.local.get(KEY))[KEY] as Array<ThreadId> | undefined) ?? [];

export async function rememberChat(threadId: ThreadId) {
  const others = (await loadChats()).filter((id) => id !== threadId);
  await chrome.storage.local.set({ [KEY]: [...others, threadId].slice(-MAX_CHATS) });
}

export function onChatsChange(listener: () => void) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && KEY in changes) listener();
  });
}
