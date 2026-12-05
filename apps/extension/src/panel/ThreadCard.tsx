import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { useState } from "react";

import type { TaskTabs } from "../host.ts";
import { isFinished, statusLabel } from "../threads.ts";
import { type PanelMessage, showTab } from "../messages.ts";
import { lastAgentMessage, pendingQuestions, replyCommand } from "./replies.ts";
import { type Server, useProjection } from "./useServer.ts";

export const STOP_FAILED = "Tabs closed, but kotrai is out of reach: agents may still be running.";

/** False when the server could not be told. */
export const stop = (message: PanelMessage) =>
  chrome.runtime.sendMessage<PanelMessage, boolean>(message);

export function ThreadCard(props: {
  readonly server: Server;
  readonly thread: OrchestrationV2ThreadShell;
  readonly label?: string;
  readonly tabs: TaskTabs | undefined;
  readonly kotraiUrl: string;
}) {
  const { server, thread, tabs } = props;
  const projection = useProjection(server.client, thread);
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const request = thread.pendingRuntimeRequest;
  const questions = pendingQuestions(thread, projection);
  const approval = request && request.kind !== "user_input" && request.kind !== "auth_refresh";
  const status = statusLabel(thread, tabs?.needsUser === true);

  const dispatch = async (command: OrchestrationV2Command) => {
    if (!server.client) return false;
    try {
      await Effect.runPromise(server.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
      setError("");
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not reach the server.");
      return false;
    }
  };

  const send = async () => {
    const text = reply.trim();
    if (!text) return;
    const command = replyCommand({ thread, projection, text, newId: () => crypto.randomUUID() });
    if (await dispatch(command)) setReply("");
  };

  const decline = () =>
    request &&
    void dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(crypto.randomUUID()),
      threadId: thread.id,
      requestId: request.id,
      decision: "decline",
    });

  return (
    <article className="card">
      <header>
        <strong>{props.label ?? thread.title}</strong>
        <span className="chip" data-status={status}>
          {status}
        </span>
      </header>
      <p className="message">{lastAgentMessage(projection) || "No reply yet."}</p>
      {questions.map((question) => (
        <p className="question" key={question.id}>
          {question.question}
          {question.options.length > 0 &&
            ` (${question.options.map((option) => option.label).join(" / ")})`}
        </p>
      ))}
      {approval && (
        <div className="row">
          {/* Approving needs the full request in view, which only kotrai shows. */}
          <span>The agent asks to run something. Open it in kotrai to approve.</span>
          <button onClick={decline}>Decline</button>
        </div>
      )}
      {thread.lastError && status === "Failed" && <p className="error">{thread.lastError}</p>}
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <input
          aria-label="Reply"
          placeholder="Reply"
          value={reply}
          onChange={(event) => setReply(event.target.value)}
        />
        <button type="submit">Send</button>
      </form>
      <footer className="row">
        {(!isFinished(thread) || tabs) && (
          <button
            onClick={() =>
              void stop({ type: "stop", threadIds: [thread.id] }).then((told) =>
                setError(told ? "" : STOP_FAILED),
              )
            }
          >
            Stop
          </button>
        )}
        {tabs && <button onClick={() => void showTab(tabs.current)}>Show</button>}
        <a href={`${props.kotraiUrl}/${thread.id}`} target="_blank" rel="noreferrer">
          Open in kotrai
        </a>
      </footer>
      {error && <p className="error">{error}</p>}
    </article>
  );
}
