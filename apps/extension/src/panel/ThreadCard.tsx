import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { ArrowUp, Eye, ExternalLink, Reply, Square } from "lucide-react";
import { useState } from "react";

import type { TaskTabs } from "../host.ts";
import { showTab } from "../messages.ts";
import { isFinished, statusLabel } from "../threads.ts";
import { lastAgentMessage, pendingQuestions, replyCommand } from "./replies.ts";
import { ApprovalNotice, errorText, newId, StatusDot, stop, STOP_FAILED } from "./ui.tsx";
import { type Server, useThread } from "./useServer.ts";

/** The last line of prose in a message, without its markdown. */
const latestLine = (message: string) =>
  message
    .split("\n")
    .map((line) => line.replace(/[`*]|^\s*(?:#+|>|[-+])\s+/g, "").trim())
    .findLast((line) => line !== "" && !line.startsWith("|")) ?? "";

export function ThreadCard(props: {
  readonly server: Server;
  readonly thread: OrchestrationV2ThreadShell;
  readonly label?: string;
  readonly tabs: TaskTabs | undefined;
  readonly kotraiUrl: string;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { server, thread, tabs } = props;
  const records = useThread(server.client, thread.id)?.view.projection ?? undefined;
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const [error, setError] = useState("");
  const request = thread.pendingRuntimeRequest;
  const questions = pendingQuestions(thread, records);
  const status = statusLabel(thread, tabs?.needsUser === true);
  const latest = latestLine(lastAgentMessage(records));
  const href = `${props.kotraiUrl}/${thread.id}`;

  const dispatch = async (command: OrchestrationV2Command) => {
    if (!server.client) return false;
    try {
      await Effect.runPromise(server.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
      setError("");
      return true;
    } catch (cause) {
      setError(errorText(cause, "That did not reach kotrai."));
      return false;
    }
  };

  const send = async () => {
    const text = reply.trim();
    if (!text) return;
    const command = replyCommand({ thread, projection: records, text, newId });
    if (await dispatch(command)) {
      setReply("");
      setReplying(false);
    }
  };

  const decline = () =>
    request &&
    void dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(newId()),
      threadId: thread.id,
      requestId: request.id,
      decision: "decline",
    });

  return (
    <article className="card">
      <header>
        <StatusDot status={status} />
        <button type="button" className="title" onClick={() => props.onOpen(thread.id)}>
          {props.label ?? thread.title}
        </button>
        <span className="status">{status}</span>
      </header>
      <p className="latest">{latest || "No reply yet."}</p>
      {questions.map((question) => (
        <p className="asks" key={question.id}>
          {question.question}
          {question.options.length > 0 &&
            ` (${question.options.map((option) => option.label).join(" / ")})`}
        </p>
      ))}
      <ApprovalNotice thread={thread} href={href} onDecline={() => void decline()} />
      {thread.lastError && status === "Failed" && <p className="error">{thread.lastError}</p>}
      {(replying || questions.length > 0) && (
        <form
          className="card-reply"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <input
            aria-label="Reply"
            placeholder="Reply"
            autoFocus={replying}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
          />
          <button type="submit" className="send" aria-label="Send reply" disabled={!reply.trim()}>
            <ArrowUp />
          </button>
        </form>
      )}
      <footer>
        {tabs && (
          <button type="button" className="chip" onClick={() => void showTab(tabs.current)}>
            <Eye aria-hidden />
            Show
          </button>
        )}
        <button
          type="button"
          className="chip"
          aria-pressed={replying}
          onClick={() => setReplying(!replying)}
        >
          <Reply aria-hidden />
          Reply
        </button>
        {(!isFinished(thread) || tabs) && (
          <button
            type="button"
            className="chip danger"
            onClick={() =>
              void stop({ type: "stop", threadIds: [thread.id] }).then((told) =>
                setError(told ? "" : STOP_FAILED),
              )
            }
          >
            <Square aria-hidden />
            Stop
          </button>
        )}
        <span className="grow" />
        <a
          className="icon"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label="Open in kotrai"
        >
          <ExternalLink />
        </a>
      </footer>
      {error && <p className="error">{error}</p>}
    </article>
  );
}
