import {
  type BrowserPlan,
  type ModelSelection,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { ownershipProblems } from "@t3tools/shared/browserOwnership";
import * as Effect from "effect/Effect";
import { ChevronRight, Play, Plus, Sparkles, Square, Trash2 } from "lucide-react";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { suggestLanes } from "./lanes.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { browserProblem, defaultSelection, modelChoices, selectionKey } from "./models.ts";
import { ThreadCard } from "./ThreadCard.tsx";
import { errorText, IconButton, Select, stop, STOP_FAILED } from "./ui.tsx";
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
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { server, host } = props;
  const [draft, setDraft] = useState(emptyDraft);
  const [bigTask, setBigTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Lanes the user opened or closed by hand; the rest are open while unfinished. */
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const saved = server.state.plans.some((plan) => plan.id === draft.id);
  const fallback = defaultSelection(server.config);

  const problems = ownershipProblems(
    draft.lanes.map((lane) => ({ lane: lane.name || "A lane", owns: ownsList(lane.owns) })),
  );
  const unable = draft.lanes.flatMap((lane) => {
    const selection = lane.modelSelection ?? fallback;
    const problem = selection && browserProblem(selection);
    return problem ? [`${lane.name || "A lane"}: ${problem}`] : [];
  });
  const labels = new Map(modelChoices(server.config).map((choice) => [choice.key, choice.label]));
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
      setError(errorText(cause, "That did not work."));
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
    <div className="scroll page">
      <div className="fields">
        <div className="row">
          <Select
            aria-label="Saved plan"
            value={saved ? draft.id : ""}
            onChange={(event) => {
              const plan = server.state.plans.find((each) => each.id === event.target.value);
              setDraft(plan ? toDraft(plan) : emptyDraft());
              setToggled({});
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
          <input
            aria-label="Plan name"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </div>
        <details className="suggest">
          <summary>
            <ChevronRight aria-hidden />
            Suggest lanes from one big task
          </summary>
          <textarea
            aria-label="Big task"
            rows={3}
            placeholder="Describe the whole job, naming the sites."
            value={bigTask}
            onChange={(event) => setBigTask(event.target.value)}
          />
          <button
            type="button"
            className="chip"
            disabled={!bigTask.trim()}
            onClick={() => {
              setToggled({});
              setDraft({
                ...draft,
                lanes: suggestLanes(bigTask).map((lane, index) => ({
                  ...emptyLane(index + 1),
                  name: lane.name,
                  instructions: lane.instructions,
                  owns: lane.owns.join(", "),
                })),
              });
            }}
          >
            <Sparkles aria-hidden />
            Suggest lanes
          </button>
        </details>
      </div>

      <div className="lane-list">
        {draft.lanes.map((lane) => {
          const selection = lane.modelSelection ?? fallback;
          const open = toggled[lane.id] ?? !saved;
          return (
            <section className="lane" key={lane.id} data-open={open}>
              <header>
                <button
                  type="button"
                  className="lane-toggle"
                  aria-expanded={open}
                  onClick={() => setToggled({ ...toggled, [lane.id]: !open })}
                >
                  <ChevronRight aria-hidden />
                  <strong>{lane.name || "Unnamed lane"}</strong>
                  <span>
                    {[
                      selection && labels.get(selectionKey(selection)),
                      ownsList(lane.owns).join(", "),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
                <IconButton
                  label="Remove lane"
                  onClick={() =>
                    setDraft({ ...draft, lanes: draft.lanes.filter((each) => each.id !== lane.id) })
                  }
                >
                  <Trash2 />
                </IconButton>
              </header>
              {open && (
                <div className="fields">
                  <div className="row">
                    <input
                      aria-label="Lane name"
                      value={lane.name}
                      onChange={(event) => setLane(lane.id, { name: event.target.value })}
                    />
                    <ModelPicker
                      config={server.config}
                      value={selection}
                      onChange={(modelSelection) => setLane(lane.id, { modelSelection })}
                      needsBrowser
                    />
                  </div>
                  <textarea
                    aria-label="What this agent does"
                    rows={2}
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
                </div>
              )}
            </section>
          );
        })}
      </div>

      {[...problems, ...unable].map((problem) => (
        <p className="error" key={problem}>
          {problem}
        </p>
      ))}
      <div className="row actions">
        <button
          type="button"
          className="chip"
          onClick={() =>
            setDraft({ ...draft, lanes: [...draft.lanes, emptyLane(draft.lanes.length + 1)] })
          }
        >
          <Plus aria-hidden />
          Add lane
        </button>
        <span className="grow" />
        {saved && (
          <IconButton
            label="Delete plan"
            disabled={busy || !server.client}
            onClick={() => void remove()}
          >
            <Trash2 />
          </IconButton>
        )}
        <button
          type="button"
          className="chip"
          disabled={busy || incomplete || !server.client}
          onClick={() => void attempt(save)}
        >
          Save
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || incomplete || problems.length + unable.length > 0 || !server.client}
          onClick={() => void start()}
        >
          <Play aria-hidden />
          Start
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      {running.length > 0 && (
        <section className="run">
          <div className="row">
            <h2>Latest run</h2>
            <span className="grow" />
            <button
              type="button"
              className="chip danger"
              onClick={() =>
                void stop({ type: "stop", threadIds: running.map(({ thread }) => thread.id) }).then(
                  (told) => setError(told ? "" : STOP_FAILED),
                )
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
  );
}
