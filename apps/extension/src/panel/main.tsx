import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-400-italic.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";

import type { ThreadId } from "@t3tools/contracts";
import { Ellipsis, ExternalLink, History, OctagonX, SquarePen, Unplug } from "lucide-react";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import mark from "../../../../assets/kotrai/north-star-small.svg";
import { readSession, SESSION } from "../messages.ts";
import { addPrefill } from "../prefill.ts";
import { forgetPairing, pair, type Pairing } from "../server.ts";
import { ChatView } from "./ChatView.tsx";
import { type Draft, emptyPlan } from "./draft.ts";
import { saveEdits } from "./draftStore.ts";
import "./panel.css";
import { PlanView } from "./PlanView.tsx";
import { SharedTabBanner, usePanelTab } from "./ShareTab.tsx";
import { TasksView } from "./TasksView.tsx";
import { themeCss } from "./theme.ts";
import { errorText, IconButton, stop, STOP_FAILED } from "./ui.tsx";
import { useHostState, usePairing, useServer } from "./useServer.ts";

const STATUS = {
  connecting: "Connecting to kotrai…",
  connected: "Connected to kotrai",
  unreachable: "Cannot reach kotrai. Retrying…",
  expired: "This pairing has expired. Unpair from the ⋯ menu and paste a new link.",
};

const VIEWS = { chat: "Chat", tasks: "Tasks", plan: "Plan" };
type View = keyof typeof VIEWS;

function PairForm() {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="pair"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        pair(link)
          .catch((cause: unknown) => setError(errorText(cause, "Pairing failed.")))
          .finally(() => setBusy(false));
      }}
    >
      <img src={mark} alt="" />
      <h1>Pair with kotrai</h1>
      <p>In kotrai, open Settings, then Connections, create a pairing link and paste it here.</p>
      <input
        aria-label="Pairing link"
        placeholder="http://localhost:3773/pair#token=…"
        value={link}
        onChange={(event) => setLink(event.target.value)}
      />
      <button className="primary" type="submit" disabled={busy || !link.trim()}>
        {busy ? "Pairing…" : "Pair"}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function usePrefill(add: (text: string) => void) {
  useEffect(() => {
    const take = () =>
      void readSession<string>(SESSION.prefill).then((text) => {
        if (!text) return;
        void chrome.storage.session.remove(SESSION.prefill);
        add(text);
      });
    take();
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "session" && SESSION.prefill in changes) take();
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, [add]);
}

function Panel({ pairing }: { readonly pairing: Pairing }) {
  const server = useServer(pairing);
  const host = useHostState();
  const tab = usePanelTab();
  const [stopError, setStopError] = useState("");
  const [view, setView] = useState<View>("chat");
  const [openChat, setOpenChat] = useState<ThreadId | null>(null);
  const [history, setHistory] = useState(false);
  const [plan, setPlan] = useState(emptyPlan);
  const [task, setTask] = useState("");
  const [add] = useState(() => (text: string) => {
    setTask((current) => addPrefill(current, text));
    setView("tasks");
  });
  usePrefill(add);
  const openInChat = (threadId: ThreadId | null) => {
    setOpenChat(threadId);
    setHistory(false);
    setView("chat");
  };
  const drafts = {
    openPlan: (draft: Draft) => {
      setPlan(draft);
      setView("plan");
    },
    showTasks: () => setView("tasks"),
  };
  const kotraiUrl = new URL(
    `/${server.config?.environment.environmentId ?? ""}`,
    pairing.httpBaseUrl,
  ).href;

  return (
    <>
      <header className="top">
        <span className="brand">
          <img src={mark} alt="kotrai" />
          <span
            className="connection"
            data-status={server.status}
            role="status"
            aria-label={STATUS[server.status]}
          />
          <span className="tip" aria-hidden>
            {STATUS[server.status]}
          </span>
        </span>
        <nav className="tabs" aria-label="Mode">
          {(Object.keys(VIEWS) as Array<View>).map((each) => (
            <button
              type="button"
              key={each}
              aria-pressed={view === each}
              onClick={() => setView(each)}
            >
              {VIEWS[each]}
            </button>
          ))}
        </nav>
        <span className="grow" />
        {view === "chat" && (
          <>
            <IconButton
              label="Chat history"
              aria-pressed={history}
              onClick={() => setHistory(!history)}
            >
              <History />
            </IconButton>
            <IconButton label="New chat" onClick={() => openInChat(null)}>
              <SquarePen />
            </IconButton>
          </>
        )}
        <button
          type="button"
          className="icon stop-all"
          aria-label="Stop all"
          onClick={() =>
            void stop({ type: "stopAll" }).then((told) => setStopError(told ? "" : STOP_FAILED))
          }
        >
          <OctagonX />
          <span className="tip" aria-hidden>
            Stop all
          </span>
        </button>
        <IconButton label="More" popoverTarget="menu">
          <Ellipsis />
        </IconButton>
        <div id="menu" popover="auto" className="menu">
          <p>{STATUS[server.status]}</p>
          <p className="host">{new URL(pairing.httpBaseUrl).host}</p>
          <a
            href={view === "chat" && openChat ? `${kotraiUrl}/${openChat}` : kotraiUrl}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink aria-hidden />
            {view === "chat" && openChat ? "Open this chat in kotrai" : "Open kotrai"}
          </a>
          <button type="button" onClick={() => void forgetPairing()}>
            <Unplug aria-hidden />
            Unpair
          </button>
        </div>
      </header>
      {(server.status === "unreachable" || server.status === "expired") && (
        <p className="banner">{STATUS[server.status]}</p>
      )}
      {stopError && <p className="banner">{stopError}</p>}
      <SharedTabBanner host={host} />
      {/* All stay mounted, so switching views keeps a half-written message or plan. */}
      <main hidden={view !== "chat"}>
        <ChatView
          server={server}
          host={host}
          tab={tab}
          kotraiUrl={kotraiUrl}
          openChat={openChat}
          setOpenChat={openInChat}
          history={history}
          drafts={drafts}
        />
      </main>
      <main hidden={view !== "tasks"}>
        <TasksView
          server={server}
          host={host}
          kotraiUrl={kotraiUrl}
          task={task}
          setTask={setTask}
          onOpen={openInChat}
        />
      </main>
      <main hidden={view !== "plan"}>
        <PlanView
          server={server}
          host={host}
          tab={tab}
          kotraiUrl={kotraiUrl}
          draft={plan}
          setDraft={(next) => {
            setPlan(next);
            void saveEdits(next);
          }}
          onOpen={openInChat}
        />
      </main>
    </>
  );
}

function App() {
  const pairing = usePairing();
  if (pairing === undefined) return null;
  return pairing === null ? <PairForm /> : <Panel key={pairing.token} pairing={pairing} />;
}

const style = document.createElement("style");
style.textContent = themeCss;
document.head.append(style);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
