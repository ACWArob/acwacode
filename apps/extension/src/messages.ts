/** What the side panel and the service worker tell each other. */
import type { ThreadId } from "@t3tools/contracts";
import type { SharedPage } from "@t3tools/shared/sharedPage";

export type PanelMessage =
  | { readonly type: "stop"; readonly threadIds: ReadonlyArray<ThreadId> }
  | { readonly type: "stopAll" }
  | {
      readonly type: "captureTab";
      readonly tabId: number;
      readonly url: string;
      readonly windowId: number;
      readonly selection: boolean;
    }
  /** Answered with why the tab cannot be shared, or "". */
  | { readonly type: "share"; readonly tabId: number; readonly windowId: number }
  | { readonly type: "unshare"; readonly windowId?: number | undefined }
  /** Whether a chat's next run only writes a draft, and so is refused the browser. */
  | { readonly type: "drafting"; readonly threadId: ThreadId; readonly on: boolean }
  /** A message is going out with the shared tab; answered with the page, or null. */
  | {
      readonly type: "sendShared";
      readonly threadId: ThreadId;
      readonly windowId: number;
      readonly tabId: number;
      readonly url: string;
      readonly page: SharedPage | null;
    };

export interface PanelReplies {
  stop: boolean;
  stopAll: boolean;
  captureTab: string | null;
  share: string;
  unshare: boolean;
  sendShared: SharedPage | null;
  /** Whether the chat was drafting until now. */
  drafting: boolean | null;
}

export const tellWorker = <T extends PanelMessage["type"]>(
  message: Extract<PanelMessage, { type: T }>,
) => chrome.runtime.sendMessage<PanelMessage, PanelReplies[T]>(message);

/** The panel holds a port named this plus its window, so the worker hears when it closes. */
export const PANEL_PORT = "panel:";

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
