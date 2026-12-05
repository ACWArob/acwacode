import { type BrowserPlan, type ModelSelection, WS_METHODS } from "@t3tools/contracts";
import { ownershipProblems } from "@t3tools/shared/browserOwnership";
import * as Effect from "effect/Effect";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { suggestLanes } from "./lanes.ts";
import { defaultSelection, ModelPicker } from "./models.tsx";
import { stop, STOP_FAILED, ThreadCard } from "./ThreadCard.tsx";
import type { Server } from "./useServer.ts";

interface DraftLane {
  readonly id: string;
  readonly name: string;
  readonly modelSelection: ModelSelection | null;
  readonly instructions: string;
  /** As typed: separated by commas, spaces or new lines. */
  readonly owns: string;
}

interface Draft {
  readonly id: string;
  readonly name: string;
  readonly lanes: ReadonlyArray<DraftLane>;
}

const emptyLane = (number: number): DraftLane => ({
  id: crypto.randomUUID(),
  name: `Lane ${number}`,
  modelSelection: null,
  instructions: "",
  owns: "",
});

const emptyDraft = (): Draft => ({
  id: crypto.randomUUID(),
  name: "New plan",
  lanes: [emptyLane(1), emptyLane(2)],
});

const toDraft = (plan: BrowserPlan): Draft => ({
  ...plan,
  lanes: plan.lanes.map((lane) => ({ ...lane, owns: lane.owns.join(", ") })),
});

const ownsList = (owns: string) => owns.split(/[,\s]+/).filter(Boolean);

export function PlanView(props: {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly kotraiUrl: string;
}) {
  const { server, host } = props;
  const [draft, setDraft] = useState(emptyDraft);
  const [bigTask, setBigTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saved = server.state.plans.some((plan) => plan.id === draft.id);
  const fallback = defaultSelection(server.config);

  const problems = ownershipProblems(
    draft.lanes.map((lane) => ({ lane: lane.name || "A lane", owns: ownsList(lane.owns) })),
  );
  const incomplete =
    !draft.name.trim() ||
    draft.lanes.length === 0 ||
    draft.lanes.some((lane) => !lane.name.trim() || !lane.instructions.trim()) ||
    !(fallback || draft.lanes.every((lane) => lane.modelSelection));

  const toPlan = (): BrowserPlan => ({
    id: draft.id,
    name: draft.name.trim(),
    lanes: draft.lanes.map((lane) => ({
      id: lane.id,
      name: lane.name.trim(),
      modelSelection: lane.modelSelection ?? fallback!,
      instructions: lane.instructions.trim(),
      owns: ownsList(lane.owns),
    })),
  });

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    server.setState(
      await Effect.runPromise(server.client![WS_METHODS.agentBrowserSavePlan](toPlan())),
    );
  };

  const start = () =>
    attempt(async () => {
      await save();
      await Effect.runPromise(
        server.client![WS_METHODS.agentBrowserStartPlan]({ planId: draft.id }),
      );
      await server.refresh();
    });

  const remove = () =>
    attempt(async () => {
      server.setState(
        await Effect.runPromise(
          server.client![WS_METHODS.agentBrowserDeletePlan]({ planId: draft.id }),
        ),
      );
      setDraft(emptyDraft());
    });

  const setLane = (id: string, change: Partial<DraftLane>) =>
    setDraft({
      ...draft,
      lanes: draft.lanes.map((lane) => (lane.id === id ? { ...lane, ...change } : lane)),
    });

  const lastRun = server.state.tasks.findLast((task) => task.planId === draft.id)?.planRunId;
  const running = server.state.tasks
    .filter((task) => lastRun && task.planRunId === lastRun)
    .flatMap((task) => {
      const thread = server.shell?.threads.find((each) => each.id === task.threadId);
      return thread ? [{ task, thread }] : [];
    });

  return (
    <>
      <div className="stack">
        <select
          aria-label="Saved plan"
          value={saved ? draft.id : ""}
          onChange={(event) => {
            const plan = server.state.plans.find((each) => each.id === event.target.value);
            setDraft(plan ? toDraft(plan) : emptyDraft());
            setError("");
          }}
        >
          <option value="">New plan</option>
          {server.state.plans.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Plan name"
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <textarea
          aria-label="Big task"
          rows={3}
          placeholder="Optional: describe the whole job, naming the sites, then suggest lanes."
          value={bigTask}
          onChange={(event) => setBigTask(event.target.value)}
        />
        <button
          disabled={!bigTask.trim()}
          onClick={() =>
            setDraft({
              ...draft,
              lanes: suggestLanes(bigTask).map((lane, index) => ({
                ...emptyLane(index + 1),
                name: lane.name,
                instructions: lane.instructions,
                owns: lane.owns.join(", "),
              })),
            })
          }
        >
          Suggest lanes
        </button>
      </div>

      {draft.lanes.map((lane) => (
        <fieldset className="card stack" key={lane.id}>
          <div className="row">
            <input
              aria-label="Lane name"
              value={lane.name}
              onChange={(event) => setLane(lane.id, { name: event.target.value })}
            />
            <button
              onClick={() =>
                setDraft({ ...draft, lanes: draft.lanes.filter((each) => each.id !== lane.id) })
              }
            >
              Remove
            </button>
          </div>
          <ModelPicker
            config={server.config}
            value={lane.modelSelection ?? fallback}
            onChange={(modelSelection) => setLane(lane.id, { modelSelection })}
          />
          <textarea
            aria-label="What this agent does"
            rows={3}
            placeholder="What this agent does"
            value={lane.instructions}
            onChange={(event) => setLane(lane.id, { instructions: event.target.value })}
          />
          <input
            aria-label="Sites it owns"
            placeholder="Sites it owns: example.com, other.org/forms"
            value={lane.owns}
            onChange={(event) => setLane(lane.id, { owns: event.target.value })}
          />
        </fieldset>
      ))}

      <div className="stack">
        <button
          onClick={() =>
            setDraft({ ...draft, lanes: [...draft.lanes, emptyLane(draft.lanes.length + 1)] })
          }
        >
          Add lane
        </button>
        {problems.map((problem) => (
          <p className="error" key={problem}>
            {problem}
          </p>
        ))}
        <div className="row">
          <button
            className="primary"
            disabled={busy || incomplete || problems.length > 0 || !server.client}
            onClick={() => void start()}
          >
            Start
          </button>
          <button
            disabled={busy || incomplete || !server.client}
            onClick={() => void attempt(save)}
          >
            Save
          </button>
          {saved && (
            <button disabled={busy || !server.client} onClick={() => void remove()}>
              Delete
            </button>
          )}
        </div>
        {error && <p className="error">{error}</p>}
      </div>

      {running.length > 0 && (
        <section>
          <div className="row">
            <h2>Latest run</h2>
            <button
              onClick={() =>
                void stop({ type: "stop", threadIds: running.map(({ thread }) => thread.id) }).then(
                  (told) => setError(told ? "" : STOP_FAILED),
                )
              }
            >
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
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
