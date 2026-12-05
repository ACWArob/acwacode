import { type ModelSelection, ProjectId, type ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Play } from "lucide-react";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { browserThreads } from "../threads.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { browserProblem, defaultSelection } from "./models.ts";
import { PromptBox } from "./PromptBox.tsx";
import { ThreadCard } from "./ThreadCard.tsx";
import { errorText, Select } from "./ui.tsx";
import type { Server } from "./useServer.ts";

const SHOWN_TASKS = 15;

export function TasksView(props: {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly kotraiUrl: string;
  readonly task: string;
  readonly setTask: (task: string) => void;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { server, host } = props;
  const [chosen, setChosen] = useState<ModelSelection | null>(null);
  const [projectId, setProjectId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const model = chosen ?? defaultSelection(server.config);
  const problem = model && browserProblem(model);
  const ready = server.client && model && !problem && !sending && props.task.trim();

  const send = async () => {
    if (!ready) return;
    setSending(true);
    try {
      await Effect.runPromise(
        server.client![WS_METHODS.agentBrowserStartTask]({
          text: props.task.trim(),
          modelSelection: model,
          ...(projectId ? { projectId: ProjectId.make(projectId) } : {}),
        }),
      );
      props.setTask("");
      setError("");
      await server.refresh();
    } catch (cause) {
      setError(errorText(cause, "The task did not start."));
    } finally {
      setSending(false);
    }
  };

  const singles = server.state.tasks.filter((task) => !task.planId).slice(-SHOWN_TASKS);
  const roots = new Set(singles.map((task) => task.threadId));
  // A delegated child appears only while it is the one asking.
  const threads = server.shell
    ? browserThreads(server.shell, roots)
        .filter((thread) => roots.has(thread.id) || thread.pendingRuntimeRequest !== null)
        .reverse()
    : [];

  return (
    <div className="scroll page">
      <PromptBox
        label="Task"
        placeholder="What should an agent do in your browser?"
        rows={3}
        value={props.task}
        onChange={props.setTask}
        onSubmit={() => void send()}
      >
        <ModelPicker config={server.config} value={model} onChange={setChosen} needsBrowser />
        <Select
          aria-label="Project"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">Browser tasks</option>
          {server.shell?.projects
            .filter((project) => !project.archivedAt && project.title !== "Browser tasks")
            .map((project) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
        </Select>
        <span className="grow" />
        <button type="submit" className="primary" disabled={!ready}>
          <Play aria-hidden />
          {sending ? "Starting…" : "Start"}
        </button>
      </PromptBox>
      {problem && <p className="error">{problem}</p>}
      {error && <p className="error">{error}</p>}
      {server.shell && threads.length === 0 && (
        <p className="hint">
          No tasks yet. Describe one above, or right-click a page and send it here.
        </p>
      )}
      {threads.map((thread) => (
        <ThreadCard
          key={thread.id}
          server={server}
          thread={thread}
          tabs={host?.tasks[thread.id]}
          kotraiUrl={props.kotraiUrl}
          onOpen={props.onOpen}
        />
      ))}
    </div>
  );
}
