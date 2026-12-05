import { type ModelSelection, ProjectId, type ThreadId } from "@t3tools/contracts";
import { ListChecks } from "lucide-react";
import { useState } from "react";

import type { HostState } from "../host.ts";
import { browserThreads } from "../threads.ts";
import { Composer } from "./Composer.tsx";
import { launchUnlessStopped } from "./draft.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { browserProblem } from "./models.ts";
import { startApi } from "./startApi.ts";
import { ThreadCard } from "./ThreadCard.tsx";
import { errorText, Select } from "./ui.tsx";
import { useDraftComposer } from "./useDraftComposer.ts";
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
  const [projectId, setProjectId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // A shared tab belongs to a chat, so nothing from it goes along here.
  const composer = useDraftComposer({
    ...props,
    tab: null,
    setError,
    text: props.task,
    setText: props.setTask,
  });
  const model: ModelSelection | null = composer.model;
  const problem = model && browserProblem(model);
  const ready = Boolean(composer.canSend && !problem && !sending);

  const send = async () => {
    if (!ready) return;
    setSending(true);
    try {
      const api = startApi(server);
      await launchUnlessStopped(api, () =>
        api.startTask({
          text: props.task.trim(),
          modelSelection: model!,
          ...(projectId ? { projectId: ProjectId.make(projectId) } : {}),
        }),
      );
      composer.setText("");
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
    <div className="mode">
      <div className="scroll page">
        {server.shell && threads.length === 0 && (
          <div className="greeting">
            <ListChecks aria-hidden />
            <h1>Hand off a task</h1>
            <p>Describe one below, or right-click a page and send it here.</p>
          </div>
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
      <div className="dock">
        {problem && <p className="error">{problem}</p>}
        {error && <p className="error">{error}</p>}
        <Composer
          label="Task"
          placeholder="What should an agent do in your browser?"
          value={props.task}
          onChange={composer.setText}
          onSubmit={() => void send()}
          sendLabel="Start task"
          canSend={ready}
          onDraft={composer.draft}
        >
          <ModelPicker
            config={server.config}
            value={model}
            onChange={composer.setModel}
            needsBrowser
          />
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
        </Composer>
      </div>
    </div>
  );
}
