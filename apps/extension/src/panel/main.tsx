import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { readSession, SESSION } from "../messages.ts";
import { forgetPairing, pair, type Pairing } from "../server.ts";
import { addPrefill } from "../prefill.ts";
import "./panel.css";
import { PlanView } from "./PlanView.tsx";
import { TasksView } from "./TasksView.tsx";
import { stop, STOP_FAILED } from "./ThreadCard.tsx";
import { useHostState, usePairing, useServer } from "./useServer.ts";

const STATUS = {
  connecting: "Connecting…",
  connected: "Connected",
  unreachable: "Cannot reach kotrai. Retrying…",
  expired: "This pairing has expired. Unpair and paste a new link.",
};

function PairForm() {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        pair(link)
          .catch((cause: unknown) =>
            setError(cause instanceof Error ? cause.message : "Pairing failed."),
          )
          .finally(() => setBusy(false));
      }}
    >
      <h1>Pair with kotrai</h1>
      <p>In kotrai, create a pairing link (Settings, Connections) and paste it here.</p>
      <input
        aria-label="Pairing link"
        placeholder="http://localhost:3773/pair#token=…"
        value={link}
        onChange={(event) => setLink(event.target.value)}
      />
      <button className="primary" type="submit" disabled={busy || !link.trim()}>
        Pair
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
  const [stopError, setStopError] = useState("");
  const [view, setView] = useState<"tasks" | "plan">("tasks");
  const [task, setTask] = useState("");
  const [add] = useState(() => (text: string) => {
    setTask((current) => addPrefill(current, text));
    setView("tasks");
  });
  usePrefill(add);
  const kotraiUrl = new URL(
    `/${server.config?.environment.environmentId ?? ""}`,
    pairing.httpBaseUrl,
  ).href;

  return (
    <>
      <header className="top">
        <nav className="row">
          <button aria-pressed={view === "tasks"} onClick={() => setView("tasks")}>
            Tasks
          </button>
          <button aria-pressed={view === "plan"} onClick={() => setView("plan")}>
            Plan
          </button>
          <button
            className="danger"
            onClick={() =>
              void stop({ type: "stopAll" }).then((told) => setStopError(told ? "" : STOP_FAILED))
            }
          >
            Stop all
          </button>
        </nav>
        <p className="row muted">
          <span>{STATUS[server.status]}</span>
          <button onClick={() => void forgetPairing()}>Unpair</button>
        </p>
        {stopError && <p className="error">{stopError}</p>}
      </header>
      {/* Both stay mounted, so switching views keeps a half-written plan. */}
      <div hidden={view !== "tasks"}>
        <TasksView
          server={server}
          host={host}
          kotraiUrl={kotraiUrl}
          task={task}
          setTask={setTask}
        />
      </div>
      <div hidden={view !== "plan"}>
        <PlanView server={server} host={host} kotraiUrl={kotraiUrl} />
      </div>
    </>
  );
}

function App() {
  const pairing = usePairing();
  if (pairing === undefined) return null;
  return pairing === null ? <PairForm /> : <Panel key={pairing.token} pairing={pairing} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
