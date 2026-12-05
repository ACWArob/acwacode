/** A draft in the chat: edit it, then start it. Nothing runs until Start is pressed. */
import { ListChecks, Play, Route } from "lucide-react";
import { useEffect, useState } from "react";

import {
  type Draft,
  draftFrom,
  draftProblems,
  isStarting,
  type ProposedDraft,
  startDraft,
} from "./draft.ts";
import { loadDraft, onDraftChange, saveDraft, type SavedDraft } from "./draftStore.ts";
import { defaultSelection } from "./models.ts";
import { Rows } from "./Rows.tsx";
import { startApi } from "./startApi.ts";
import { errorText } from "./ui.tsx";
import type { Server } from "./useServer.ts";

export interface DraftActions {
  readonly openPlan: (draft: Draft) => void;
  readonly showTasks: () => void;
}

export function DraftCard(props: {
  /** The reply it came in, which is what the edits are kept under. */
  readonly id: string;
  readonly proposed: ProposedDraft;
  readonly server: Server;
  readonly actions: DraftActions;
}) {
  const { id, server } = props;
  const [saved, setSaved] = useState<SavedDraft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [initial] = useState(() => draftFrom(props.proposed, `draft:${id}`, server.config));
  useEffect(() => {
    void loadDraft(initial.id).then((stored) =>
      setSaved(stored ?? { draft: initial, started: [] }),
    );
    return onDraftChange(initial.id, setSaved);
  }, [initial]);
  if (!saved) return null;

  const { draft } = saved;
  const plan = draft.kind === "plan";
  const fallback = defaultSelection(server.config);
  // The server knows of a plan started from the Plan view too, and which of its lanes got going.
  const lanes = plan ? server.state.tasks.filter((task) => task.planId === draft.id) : [];
  const planRan = lanes.length > 0;
  const started = new Set(planRan ? lanes.map((task) => task.lane?.id ?? "") : saved.started);
  const working = busy || isStarting(draft.id);
  const waiting = draft.rows.filter((row) => !started.has(row.id));
  const done = planRan || (started.size > 0 && (plan || waiting.length === 0));
  const problems = done ? [] : draftProblems(plan ? draft : { ...draft, rows: waiting }, fallback);

  const keep = (next: SavedDraft) => {
    setSaved(next);
    return saveDraft(next);
  };
  const edit = (patch: Partial<Draft>) =>
    void keep({ ...saved, draft: { ...draft, ...patch } }).catch(() => undefined);

  /** Opening the Plan view keeps the draft, so its edits there come back here. */
  const openInPlan = () =>
    void keep(saved).then(
      () => props.actions.openPlan(draft),
      () => props.actions.openPlan(draft),
    );

  const start = async () => {
    setBusy(true);
    let ran = saved.started;
    try {
      await startDraft({
        draft,
        fallback,
        started,
        api: startApi(server),
        onStarted: (rows) => {
          ran = [...ran, ...rows];
          return keep({ draft, started: ran });
        },
      });
      setError("");
    } catch (cause) {
      setError(errorText(cause, "That did not start."));
    } finally {
      setBusy(false);
      await server.refresh().catch(() => undefined);
    }
  };

  const Icon = plan ? Route : ListChecks;
  return (
    <section className="draft" aria-label={plan ? "Plan draft" : "Task list draft"}>
      <header>
        <Icon aria-hidden />
        <input
          aria-label={plan ? "Plan name" : "List name"}
          value={draft.name}
          disabled={done || working}
          onChange={(event) => edit({ name: event.target.value })}
        />
        <span className="badge">{done ? "Started" : "Not started"}</span>
      </header>
      <fieldset disabled={working}>
        {done ? (
          <ul className="rows">
            {draft.rows.map((row) => (
              <li key={row.id} className="row-done">
                {row.name}
                {!started.has(row.id) && <span className="hint"> · did not start</span>}
              </li>
            ))}
          </ul>
        ) : (
          <Rows
            draft={draft}
            onChange={(rows) => edit({ rows })}
            config={server.config}
            fallback={fallback}
            started={started}
          />
        )}
      </fieldset>
      {problems.map((problem) => (
        <p className="error" key={problem}>
          {problem}
        </p>
      ))}
      {error && <p className="error">{error}</p>}
      <footer>
        {plan && (
          <button type="button" className="chip" disabled={working} onClick={openInPlan}>
            {done ? "View in Plan" : "Open in Plan"}
          </button>
        )}
        {!plan && started.size > 0 && (
          <button type="button" className="chip" onClick={props.actions.showTasks}>
            View in Tasks
          </button>
        )}
        <span className="grow" />
        {!done && (
          <button
            type="button"
            className="primary"
            disabled={working || problems.length > 0 || !server.client}
            onClick={() => void start()}
          >
            <Play aria-hidden />
            {working ? "Starting…" : started.size > 0 ? "Start the rest" : "Start"}
          </button>
        )}
      </footer>
    </section>
  );
}
