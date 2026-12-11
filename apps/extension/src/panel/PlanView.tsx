import { type ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Play, Route, Square, Trash2 } from "lucide-react";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { Composer } from "./Composer.tsx";
import {
  type Draft,
  draftProblems,
  emptyPlan,
  planOf,
  planToDraft,
  savable,
  startDraft,
} from "./draft.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { defaultSelection } from "./models.ts";
import { Rows } from "./Rows.tsx";
import { type PanelTab, ShareChip } from "./ShareTab.tsx";
import { startApi } from "./startApi.ts";
import { ThreadCard } from "./ThreadCard.tsx";
import { errorText, IconButton, Select, stop, STOP_FAILED } from "./ui.tsx";
import { useDraftComposer } from "./useDraftComposer.ts";
import type { Server } from "./useServer.ts";

export function PlanView(props: {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly tab: PanelTab;
  readonly kotraiUrl: string;
  readonly draft: Draft;
  readonly setDraft: (draft: Draft) => void;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { server, host, draft } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const composer = useDraftComposer({ ...props, setError });
  const saved = server.state.plans.some((plan) => plan.id === draft.id);
  const fallback = defaultSelection(server.config);
  const problems = draft.rows.length > 0 ? draftProblems(draft, fallback) : [];
  const ready = !busy && server.client !== null;

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      setError("");
    } catch (cause) {
      setError(errorText(cause, "That did not work."));
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    attempt(async () => {
      await startApi(server).savePlan(planOf(draft, fallback));
    });

  const start = () => {
    const api = startApi(server);
    return attempt(async () => {
      // A saved plan can be run again, so nothing counts as already started.
      try {
        await startDraft({ draft, fallback, started: new Set(), api, onStarted: () => undefined });
      } finally {
        // A start that failed part way still leaves lanes running, which have to show.
        await server.refresh();
      }
    });
  };

  const remove = () =>
    attempt(async () => {
      server.setState(
        await Effect.runPromise(
          server.client![WS_METHODS.agentBrowserDeletePlan]({ planId: draft.id }),
        ),
      );
      props.setDraft(emptyPlan());
    });

  const lastRun = server.state.tasks.findLast((task) => task.planId === draft.id)?.planRunId;
  const running = server.state.tasks
    .filter((task) => lastRun && task.planRunId === lastRun)
    .flatMap((task) => {
      const thread = server.shell?.threads.find((each) => each.id === task.threadId);
      return thread ? [{ task, thread }] : [];
    });

  return (
    <div className="mode">
      <div className="scroll page">
        {server.state.plans.length > 0 && (
          <Select
            aria-label="Saved plan"
            value={saved ? draft.id : ""}
            onChange={(event) => {
              const plan = server.state.plans.find((each) => each.id === event.target.value);
              props.setDraft(plan ? planToDraft(plan) : emptyPlan());
              setError("");
            }}
          >
            <option value="">New plan</option>
            {server.state.plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
          </Select>
        )}
        {draft.rows.length === 0 && (
          <div className="greeting">
            <Route aria-hidden />
            <h1>Plan a job across agents</h1>
            <p>Describe it below and an agent drafts the lanes, or add them yourself.</p>
          </div>
        )}
        <section className="draft" aria-label="Plan">
          {draft.rows.length > 0 && (
            <header>
              <Route aria-hidden />
              <input
                aria-label="Plan name"
                value={draft.name}
                onChange={(event) => props.setDraft({ ...draft, name: event.target.value })}
              />
              {saved && (
                <IconButton label="Delete plan" disabled={!ready} onClick={() => void remove()}>
                  <Trash2 />
                </IconButton>
              )}
            </header>
          )}
          <Rows
            key={draft.id}
            draft={draft}
            onChange={(rows) => props.setDraft({ ...draft, rows })}
            config={server.config}
            fallback={fallback}
          />
          {problems.map((problem) => (
            <p className="error" key={problem}>
              {problem}
            </p>
          ))}
          {draft.rows.length > 0 && (
            <footer>
              <button
                type="button"
                className="chip"
                disabled={!ready || !savable(draft, fallback)}
                onClick={() => void save()}
              >
                Save
              </button>
              <span className="grow" />
              <button
                type="button"
                className="primary"
                disabled={!ready || problems.length > 0}
                onClick={() => void start()}
              >
                <Play aria-hidden />
                Start
              </button>
            </footer>
          )}
        </section>

        {running.length > 0 && (
          <section className="run">
            <div className="row">
              <h2>Latest run</h2>
              <span className="grow" />
              <button
                type="button"
                className="chip danger"
                onClick={() =>
                  void stop({
                    type: "stop",
                    threadIds: running.map(({ thread }) => thread.id),
                  }).then((told) => setError(told ? "" : STOP_FAILED))
                }
              >
                <Square aria-hidden />
                Stop all lanes
              </button>
            </div>
            <div className="lanes">
              {running.map(({ task, thread }) => (
                <ThreadCard
                  key={thread.id}
                  server={server}
                  thread={thread}
                  label={task.lane?.name ?? thread.title}
                  tabs={host?.tasks[thread.id]}
                  kotraiUrl={props.kotraiUrl}
                  onOpen={props.onOpen}
                />
              ))}
            </div>
          </section>
        )}
      </div>
      <div className="dock">
        {error && <p className="error">{error}</p>}
        <Composer
          label="Goal"
          placeholder="Describe the whole job, naming the sites"
          value={composer.text}
          onChange={composer.setText}
          onSubmit={() => void composer.draft("plan")}
          sendLabel="Make a plan"
          canSend={composer.canSend}
          chip={
            <ShareChip host={host} tab={props.tab} onError={setError} disabled={composer.sending} />
          }
        >
          <ModelPicker
            config={server.config}
            value={composer.model}
            onChange={composer.setModel}
            needsBrowser
          />
        </Composer>
      </div>
    </div>
  );
}
