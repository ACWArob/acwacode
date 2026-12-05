/** What the side panel and the service worker tell each other. */
import type { ThreadId } from "@t3tools/contracts";

export type PanelMessage =
  | { readonly type: "stop"; readonly threadIds: ReadonlyArray<ThreadId> }
  | { readonly type: "stopAll" };

/** Keys in `chrome.storage.session`. */
export const SESSION = {
  host: "host",
  prefill: "prefill",
  notified: "notified",
  /** When Stop all was last pressed, so a message still on its way is stopped on arrival. */
  stoppedAll: "stoppedAll",
} as const;

export const readSession = async <T>(key: string) =>
  (await chrome.storage.session.get(key))[key] as T | undefined;

/** Brings an agent's tab to the front, for the user; nothing else ever focuses that window. */
export async function showTab(tabId: number) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true, state: "normal" });
}
