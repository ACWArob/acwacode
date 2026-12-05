import { type ModelSelection, ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { browserThreads } from "../threads.ts";
import { defaultSelection, ModelPicker } from "./models.tsx";
import { ThreadCard } from "./ThreadCard.tsx";
import type { Server } from "./useServer.ts";

const SHOWN_TASKS = 15;

export function TasksView(props: {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly kotraiUrl: string;
  readonly task: string;
  readonly setTask: (task: string) => void;
}) {
  const { server, host } = props;
  const [chosen, setChosen] = useState<ModelSelection | null>(null);
  const [projectId, setProjectId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const model = chosen ?? defaultSelection(server.config);

  const send = async () => {
    const text = props.task.trim();
    if (!text || !model || !server.client) return;
    setSending(true);
    try {
      await Effect.runPromise(
        server.client[WS_METHODS.agentBrowserStartTask]({
          text,
          modelSelection: model,
          ...(projectId ? { projectId: ProjectId.make(projectId) } : {}),
        }),
      );
      props.setTask("");
      setError("");
      await server.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The task did not start.");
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
    <>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label="Task"
          rows={5}
          placeholder="What should an agent do in your browser?"
          value={props.task}
          onChange={(event) => props.setTask(event.target.value)}
        />
        <ModelPicker config={server.config} value={model} onChange={setChosen} />
        <select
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
        </select>
        <button className="primary" type="submit" disabled={sending || !server.client || !model}>
          {sending ? "Starting…" : "Send"}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      {threads.map((thread) => (
        <ThreadCard
          key={thread.id}
          server={server}
          thread={thread}
          tabs={host?.tasks[thread.id]}
          kotraiUrl={props.kotraiUrl}
        />
      ))}
    </>
  );
}
