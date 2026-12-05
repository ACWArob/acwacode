/**
 * The "This page" chip: one look at the tab the user is on, only when they tap it. Agents have no
 * way to reach this.
 */
import type { PageAttachment } from "./chat.ts";

export interface PageSource {
  readonly activeTab: () => Promise<
    { id?: number | undefined; url?: string | undefined } | undefined
  >;
  /** The selected text of the page itself; a frame inside it could script a selection of its own. */
  readonly selection: (tabId: number) => Promise<string>;
}

// Injected into the page, so it can reference nothing outside itself.
const selectedText = () =>
  document.activeElement instanceof HTMLInputElement ? "" : String(window.getSelection() ?? "");

const chromeSource: PageSource = {
  activeTab: async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0],
  selection: async (tabId) => {
    const [top] = await chrome.scripting.executeScript({ target: { tabId }, func: selectedText });
    return top?.result ?? "";
  },
};

export async function readThisPage(source = chromeSource): Promise<PageAttachment> {
  const tab = await source.activeTab();
  if (tab?.id === undefined || !/^https?:/i.test(tab.url ?? "")) {
    throw new Error("Open a web page first. Chrome does not let extensions read this one.");
  }
  const selection = await source.selection(tab.id).catch(() => "");
  return { url: tab.url!, selection: selection.trim() };
}
