/**
 * The composer's "Share this tab" row. The panel only learns the current tab's title and icon from
 * it; the page itself is read when a message goes out with sharing on.
 */
import { Globe } from "lucide-react";
import { useEffect, useState } from "react";

import type { HostState } from "../host.ts";
import { PANEL_PORT, tellWorker } from "../messages.ts";

export interface PanelTab {
  /** The window this panel sits beside. */
  readonly windowId: number | undefined;
  readonly active: chrome.tabs.Tab | undefined;
}

export function usePanelTab(): PanelTab {
  const [windowId, setWindowId] = useState<number>();
  const [active, setActive] = useState<chrome.tabs.Tab>();
  useEffect(() => {
    void chrome.windows.getCurrent().then((window) => setWindowId(window.id));
  }, []);
  useEffect(() => {
    if (windowId === undefined) return;
    const read = () =>
      void chrome.tabs.query({ active: true, windowId }).then(([tab]) => setActive(tab));
    read();
    chrome.tabs.onActivated.addListener(read);
    chrome.tabs.onUpdated.addListener(read);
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
      chrome.tabs.onActivated.removeListener(read);
      chrome.tabs.onUpdated.removeListener(read);
    };
  }, [windowId]);
  return { windowId, active };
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

export function ShareRow(props: {
  readonly host: HostState | undefined;
  readonly tab: PanelTab;
  readonly onError: (message: string) => void;
}) {
  const { windowId, active } = props.tab;
  const on = isSharingHere(props.host, props.tab);
  const switched = !on && windowId !== undefined && props.host?.switchedIn === windowId;
  const shareable = /^https?:/i.test(active?.url ?? "");
  const toggle = () => {
    if (on) return void tellWorker({ type: "unshare" }).then(() => props.onError(""));
    if (active?.id === undefined || windowId === undefined) return;
    void tellWorker({ type: "share", tabId: active.id, windowId }).then(props.onError);
  };
  return (
    <div className="share" data-on={on}>
      {switched && <p>You switched tabs, so sharing stopped.</p>}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={!on && !shareable}
        onClick={toggle}
      >
        <Favicon url={active?.favIconUrl} />
        <span className="name">{active?.title || "This tab"}</span>
        <span className="state">
          {on ? "Sharing" : switched ? "Share this one instead" : "Share this tab"}
        </span>
        <span className="knob" aria-hidden />
      </button>
    </div>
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
