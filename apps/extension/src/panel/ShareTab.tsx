/**
 * The composer's tab chip, which shares the current tab. The panel only learns the current tab's title and icon from
 * it; the page itself is read when a message goes out with sharing on.
 */
import { Globe } from "lucide-react";
import { pdfUrl, shareCurrent, type ContextChip } from "./context.ts";
import { fileChip, localPdf, readTab, readTabPdf, tabPdfSource } from "./contextCapture.ts";
import { useEffect, useState } from "react";

import type { HostState } from "../host.ts";
import { PANEL_PORT, tellWorker } from "../messages.ts";

interface ContextDraft {
  readonly override?: boolean;
  readonly range?: string;
  readonly chips: ReadonlyArray<ContextChip>;
}

const emptyDraft: ContextDraft = { chips: [] };
const AUTO_SHARE = "shareCurrentTabAutomatically";

export interface PanelTab {
  readonly automatic: boolean;
  readonly setAutomatic: (value: boolean) => void;
  readonly draft: ContextDraft;
  readonly setDraft: (draft: ContextDraft) => void;
  readonly loaded: boolean;
  readonly pdfSource: string | null;
  readonly storageError: string;
  /** The window this panel sits beside. */
  readonly windowId: number | undefined;
  readonly active: chrome.tabs.Tab | undefined;
}

export function usePanelTab(): PanelTab {
  const [windowId, setWindowId] = useState<number>();
  const [page, setPage] = useState<{ tab: chrome.tabs.Tab | undefined; pdf: string | null }>();
  const [storageError, setStorageError] = useState("");
  const writeStorage = (work: Promise<void>) => {
    void work.then(
      () => setStorageError(""),
      () => setStorageError("Chrome could not save this panel’s context. Keep the panel open."),
    );
  };
  useEffect(() => {
    void chrome.windows.getCurrent().then((window) => setWindowId(window.id));
  }, []);
  useEffect(() => {
    if (windowId === undefined) return;
    let generation = 0;
    const read = async () => {
      const request = ++generation;
      const [tab] = await chrome.tabs.query({ active: true, windowId });
      const pdf = await tabPdfSource(tab);
      if (request === generation) setPage({ tab, pdf });
    };
    const activated = ({ windowId: activatedWindow }: chrome.tabs.OnActivatedInfo) => {
      if (activatedWindow === windowId) void read();
    };
    const updated = (_id: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (
        tab.active &&
        tab.windowId === windowId &&
        (change.status === "complete" || change.title)
      ) {
        void read();
      }
    };
    void read();
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    // The worker ends sharing when this closes, and a restarted worker needs a new one.
    let port: chrome.runtime.Port;
    let closed = false;
    const hold = () => {
      port = chrome.runtime.connect({ name: `${PANEL_PORT}${windowId}` });
      port.onDisconnect.addListener(() => {
        if (!closed) hold();
      });
    };
    hold();
    return () => {
      closed = true;
      port.disconnect();
      generation++;
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
    };
  }, [windowId]);
  const [automatic, setAutomatic] = useState<boolean>();
  const [stored, setStored] = useState<{ key: string; draft: ContextDraft }>();
  const key = `contextDraft:${windowId}`;
  useEffect(() => {
    let live = true;
    void chrome.storage.local.get(AUTO_SHARE).then((value) => {
      if (live) setAutomatic(value[AUTO_SHARE] !== false);
    });
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[AUTO_SHARE]) {
        setAutomatic(changes[AUTO_SHARE].newValue !== false);
      }
    };
    chrome.storage.onChanged.addListener(changed);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, []);
  useEffect(() => {
    if (windowId === undefined) return;
    let live = true;
    void chrome.storage.session.get(key).then((value) => {
      if (live) setStored({ key, draft: (value[key] as ContextDraft | undefined) ?? emptyDraft });
    });
    return () => {
      live = false;
    };
  }, [windowId, key]);
  return {
    windowId,
    active: page?.tab,
    pdfSource: page?.pdf ?? null,
    storageError,
    loaded: automatic !== undefined && stored?.key === key,
    automatic: automatic ?? false,
    setAutomatic: (value) => {
      setAutomatic(value);
      writeStorage(chrome.storage.local.set({ [AUTO_SHARE]: value }));
    },
    draft: stored?.key === key ? stored.draft : emptyDraft,
    setDraft: (draft) => {
      setStored({ key, draft });
      writeStorage(chrome.storage.session.set({ [key]: draft }));
    },
  };
}

export const isSharingHere = (host: HostState | undefined, tab: PanelTab) =>
  tab.windowId !== undefined && host?.shared?.windowId === tab.windowId;

function Favicon({ url }: { readonly url: string | undefined }) {
  const [broken, setBroken] = useState<string>();
  return url && broken !== url ? (
    <img src={url} alt="" onError={() => setBroken(url)} />
  ) : (
    <Globe aria-hidden />
  );
}

export function ShareChip(props: {
  readonly host: HostState | undefined;
  readonly tab: PanelTab;
  readonly disabled?: boolean;
  readonly onError: (message: string) => void;
}) {
  const { active, automatic, draft, loaded, setAutomatic, setDraft, windowId } = props.tab;
  const [tabs, setTabs] = useState<chrome.tabs.Tab[]>();
  const [busy, setBusy] = useState(false);
  const url = active?.url ?? "";
  const pdf = props.tab.pdfSource;
  const shareable = Boolean(pdf || /^https?:/i.test(url));
  const on = loaded && shareable && shareCurrent(automatic, draft.override);
  const capture = async (read: () => Promise<ContextChip>) => {
    setBusy(true);
    try {
      const chip = await read();
      const chips = [...draft.chips, chip];
      if (chips.length > 8 || JSON.stringify(chips).length > 6_000_000) {
        throw new Error("Remove some attachments before adding more context.");
      }
      setDraft({ ...draft, chips });
      props.onError("");
    } catch (cause) {
      props.onError(cause instanceof Error ? cause.message : "Could not add context.");
    } finally {
      setBusy(false);
    }
  };
  const textChip = (label: string, text: string) => ({ id: crypto.randomUUID(), label, text });
  const detach = () => {
    if (isSharingHere(props.host, props.tab)) void tellWorker({ type: "unshare", windowId });
  };
  return (
    <fieldset className="context-chips" disabled={!loaded || busy || props.disabled}>
      <button
        type="button"
        className="tab-chip"
        aria-label={
          on
            ? `Remove current tab: ${active?.title || "Current tab"}`
            : "Current tab excluded. Add current tab"
        }
        aria-pressed={on}
        disabled={!shareable}
        onClick={() => {
          if (on) detach();
          setDraft({ ...draft, override: !on });
        }}
      >
        <Favicon url={active?.favIconUrl} />
        <span className="name">{on ? active?.title || "Current tab" : "Current tab excluded"}</span>
        <span className="state">{on ? "×" : "+"}</span>
      </button>
      {on && pdf && (
        <div>
          <select
            aria-label="PDF pages"
            value={draft.range === undefined ? "whole" : "range"}
            onChange={(event) => {
              const { range: _range, ...rest } = draft;
              setDraft(event.target.value === "whole" ? rest : { ...rest, range: "" });
            }}
          >
            <option value="whole">Whole PDF</option>
            <option value="range">Page range</option>
          </select>
          {draft.range !== undefined && (
            <input
              aria-label="Page range"
              placeholder="2-5"
              value={draft.range}
              onChange={(event) => setDraft({ ...draft, range: event.target.value })}
            />
          )}
        </div>
      )}
      {draft.chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="chip"
          aria-label={`Remove ${chip.label}`}
          onClick={() =>
            setDraft({ ...draft, chips: draft.chips.filter(({ id }) => id !== chip.id) })
          }
        >
          {chip.label} ×
        </button>
      ))}
      <details>
        <summary>+ Add context</summary>
        <button
          type="button"
          className="chip"
          onClick={() => {
            void chrome.tabs
              .query({})
              .then((all) =>
                setTabs(
                  all.filter(
                    (tab) =>
                      tab.id !== active?.id &&
                      (pdfUrl(tab.url ?? "") || /^https?:/i.test(tab.url ?? "")),
                  ),
                ),
              );
          }}
        >
          Other open tabs
        </button>
        {tabs && (
          <select
            aria-label="Other open tabs"
            value=""
            onChange={(event) => {
              const tab = tabs.find(({ id }) => String(id) === event.target.value);
              if (!tab?.id || !tab.url) return;
              const { id, url, title = url } = tab;
              void capture(async () => {
                const source = await tabPdfSource(tab);
                if (source) {
                  const pdf = await readTabPdf(source, title, "");
                  return textChip(
                    pdf.title,
                    `${url}
${pdf.text}`,
                  );
                }
                return textChip(
                  title,
                  `${url}
${await readTab(id, url, windowId!, false)}`,
                );
              });
            }}
          >
            <option value="">{tabs.length ? "Choose a tab" : "No other readable tabs"}</option>
            {tabs.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.title || tab.url}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="chip"
          disabled={active?.id === undefined}
          onClick={() =>
            void capture(async () =>
              textChip("Selected text", await readTab(active!.id!, url, windowId!, true)),
            )
          }
        >
          Selected text
        </button>
        <button
          type="button"
          className="chip"
          disabled={windowId === undefined}
          onClick={() =>
            void capture(async () => {
              const url = await chrome.tabs.captureVisibleTab(windowId!, {
                format: "jpeg",
                quality: 80,
              });
              return fileChip("Visible page.jpg", await (await fetch(url)).blob());
            })
          }
        >
          Screenshot
        </button>
        <label>
          File{" "}
          <input
            type="file"
            aria-label="File"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void capture(async () => {
                if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
                  const pdf = await localPdf(file);
                  return textChip(pdf.title, pdf.text);
                }
                return fileChip(file.name, file);
              });
            }}
          />
        </label>
      </details>
      {props.tab.storageError && <p role="alert">{props.tab.storageError}</p>}
      <label>
        <input
          type="checkbox"
          checked={automatic}
          onChange={(event) => {
            if (!event.target.checked) detach();
            setAutomatic(event.target.checked);
            const { override: _override, ...rest } = draft;
            setDraft(rest);
          }}
        />
        Share current tab automatically
      </label>
    </fieldset>
  );
}

/** Shown over every view while a run has its hands on the shared tab. */
export function SharedTabBanner({ host }: { readonly host: HostState | undefined }) {
  const use = host?.shared?.use;
  if (!use) return null;
  return (
    <div className="using" role="status" data-tone={use.needsUser ? "needs" : "plain"}>
      <span>
        {use.needsUser ? "Agent is waiting for you in the shared tab" : "Agent is using this tab"}
      </span>
      <button type="button" className="chip" onClick={() => void tellWorker({ type: "unshare" })}>
        Stop sharing
      </button>
    </div>
  );
}
