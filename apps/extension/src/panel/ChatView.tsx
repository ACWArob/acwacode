import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
  ProjectId,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { isChatOnlyModel } from "@t3tools/shared/chatOnlyModel";
import * as Effect from "effect/Effect";
import { ArrowLeft, ArrowUp, ExternalLink, Globe, Search, Square, X } from "lucide-react";
import { useState } from "react";

import { rememberChat } from "../chats.ts";
import type { HostState, TaskTabs } from "../host.ts";
import { readSession, SESSION, showTab } from "../messages.ts";
import { isRunning, statusLabel } from "../threads.ts";
import mark from "../../../../assets/kotrai/north-star-small.svg";
import {
  chatRows,
  type ChatRow,
  chatSend,
  type ChatStep,
  type PageAttachment,
  recentChats,
} from "./chat.ts";
import { Markdown } from "./Markdown.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { defaultSelection } from "./models.ts";
import { PromptBox } from "./PromptBox.tsx";
import { replyCommand } from "./replies.ts";
import { readThisPage } from "./thisPage.ts";
import {
  ApprovalNotice,
  errorText,
  IconButton,
  newId,
  Select,
  StatusDot,
  stop,
  STOP_FAILED,
} from "./ui.tsx";
import { type Server, useThread } from "./useServer.ts";

const SHOWN_CHATS = 40;
const SHOWN_STEPS = 4;

interface Props {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly kotraiUrl: string;
  readonly openChat: ThreadId | null;
  readonly setOpenChat: (threadId: ThreadId | null) => void;
}

/** Keyed by chat, so a half-written message never follows you into another thread. */
export const ChatView = (props: Props) => <Conversation key={props.openChat ?? "new"} {...props} />;

const ago = (at: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 60) return minutes < 1 ? "now" : `${minutes}m`;
  return minutes < 1_440 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1_440)}d`;
};

const hostOf = (url: string) => new URL(url).host;

function Recents(props: Pick<Props, "server" | "host" | "setOpenChat">) {
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const { shell } = props.server;
  const chats = shell ? recentChats(shell, query, SHOWN_CHATS) : [];
  if (shell && shell.threads.length === 0) {
    return (
      <div className="scroll empty">
        <img src={mark} alt="" />
        <p>Ask an agent anything, or have it do something in your browser.</p>
      </div>
    );
  }
  return (
    <div className="scroll recents">
      <label className="search">
        <Search aria-hidden />
        <input
          aria-label="Search chats"
          placeholder="Search chats"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <ul>
        {chats.map(({ thread, project, at }) => (
          <li key={thread.id}>
            <button type="button" onClick={() => props.setOpenChat(thread.id)}>
              <StatusDot
                status={statusLabel(thread, props.host?.tasks[thread.id]?.needsUser === true)}
              />
              <span className="title">{thread.title}</span>
              <span className="meta">
                <span>{project}</span>
                <time>{ago(at, now)}</time>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shell && chats.length === 0 && <p className="hint">No chat matches “{query}”.</p>}
    </div>
  );
}

function Steps({ steps }: { readonly steps: ReadonlyArray<ChatStep> }) {
  const earlier = steps.length > SHOWN_STEPS + 1 ? steps.slice(0, -SHOWN_STEPS) : [];
  const list = (shown: ReadonlyArray<ChatStep>) => (
    <ol className="trail">
      {shown.map((step) => (
        <li key={step.id} data-state={step.state}>
          <span className="label">
            {step.label}
            {step.state === "failed" && " (failed)"}
          </span>
          {step.detail && <span className="detail">{step.detail}</span>}
        </li>
      ))}
    </ol>
  );
  return (
    <div>
      {earlier.length > 0 && (
        <details className="earlier">
          <summary>{earlier.length} earlier steps</summary>
          {list(earlier)}
        </details>
      )}
      {list(steps.slice(earlier.length))}
    </div>
  );
}

function Row(props: {
  readonly row: ChatRow;
  readonly pendingId: string | undefined;
  readonly answer: (text: string) => void;
}) {
  const { row } = props;
  switch (row.type) {
    case "user":
      return (
        <div className="bubble">
          {row.text && <p>{row.text}</p>}
          {row.page && (
            <a className="page-tag" href={row.page.url} target="_blank" rel="noreferrer">
              <Globe aria-hidden />
              {row.page.url.replace(/^https?:\/\//, "")}
              {row.page.quoted > 0 && ` · ${row.page.quoted} characters selected`}
            </a>
          )}
        </div>
      );
    case "agent":
      return <Markdown text={row.text} />;
    case "steps":
      return <Steps steps={row.steps} />;
    case "question": {
      const pending = props.pendingId === row.requestId;
      const only = row.questions.length === 1 && !row.questions[0]!.multiSelect;
      return (
        <div className="question">
          {row.questions.map((question) => (
            <div key={question.id}>
              <p>{question.question}</p>
              {pending && only && (
                <div className="options">
                  {question.options.map((option) => (
                    <button
                      type="button"
                      key={option.label}
                      onClick={() => props.answer(option.label)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      );
    }
    default:
      return <p className={row.type === "error" ? "error" : "hint"}>{row.text}</p>;
  }
}

/** The tab an agent holds in this chat, and whether it is waiting for the user there. */
function TabNotice({ tabs }: { readonly tabs: TaskTabs | undefined }) {
  if (!tabs) return null;
  return (
    <div className="notice" data-tone={tabs.needsUser ? "needs" : "plain"}>
      <span>{tabs.needsUser ? "Waiting for you in Chrome." : "Working in its own tab."}</span>
      <button type="button" className="quiet" onClick={() => void showTab(tabs.current)}>
        Show tab
      </button>
    </div>
  );
}

function Conversation(props: Props) {
  const { server, openChat } = props;
  const thread: OrchestrationV2ThreadShell | undefined = server.shell?.threads.find(
    (each) => each.id === openChat,
  );
  const live = useThread(server.client, openChat);
  const [text, setText] = useState("");
  const [page, setPage] = useState<PageAttachment | null>(null);
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [projectId, setProjectId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const model = picked ?? thread?.modelSelection ?? defaultSelection(server.config);
  const tabs = openChat ? props.host?.tasks[openChat] : undefined;
  const status = thread ? statusLabel(thread, tabs?.needsUser === true) : "";
  const running = thread !== undefined && isRunning(thread);
  const projection = live?.view.projection ?? null;
  const rows = chatRows(projection);
  const href = `${props.kotraiUrl}/${openChat}`;
  const ready = server.client && model && (!openChat || (thread && projection));

  const dispatch = async (command: OrchestrationV2Command) => {
    await Effect.runPromise(server.client![ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
  };

  /** Anything that sets a thread going, so Stop all covers it from its first moment. */
  const deliver = async (
    threadId: ThreadId,
    /** When the user pressed send. */
    startedAt: number,
    work: () => Promise<unknown>,
  ) => {
    await rememberChat(threadId);
    await work();
    if (((await readSession<number>(SESSION.stoppedAll)) ?? 0) >= startedAt) {
      await stop({ type: "stop", threadIds: [threadId] });
    }
  };

  /** A tapped option is the whole answer; whatever is half-written stays in the composer. */
  const answer = (label: string) => {
    if (!thread || !server.client) return;
    const command = replyCommand({
      thread,
      projection: projection ?? undefined,
      text: label,
      newId,
    });
    void deliver(thread.id, Date.now(), () => dispatch(command)).catch((cause: unknown) =>
      setError(errorText(cause, "That did not reach kotrai.")),
    );
  };

  const send = async (value: string) => {
    if (!value.trim() || !ready || sending) return;
    setSending(true);
    const startedAt = Date.now();
    try {
      const client = server.client!;
      const target = thread
        ? { thread, projection: projection ?? undefined }
        : {
            thread: null,
            projectId: projectId
              ? ProjectId.make(projectId)
              : (await Effect.runPromise(client[WS_METHODS.projectsEnsureScratch]({}))).projectId,
            runtimeMode: server.config!.settings.defaultRuntimeMode,
          };
      const sent = chatSend({ target, text: value, page, model, newId });
      await deliver(sent.threadId, startedAt, async () => {
        if (sent.type === "command") await dispatch(sent.command);
        else await Effect.runPromise(client[ORCHESTRATION_V2_WS_METHODS.launchThread](sent.input));
      });
      setText("");
      setPage(null);
      setError("");
      props.setOpenChat(sent.threadId);
    } catch (cause) {
      setError(errorText(cause, "That did not reach kotrai."));
    } finally {
      setSending(false);
    }
  };

  const decline = () => {
    const request = thread?.pendingRuntimeRequest;
    if (!request) return;
    void dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(newId()),
      threadId: thread.id,
      requestId: request.id,
      decision: "decline",
    }).catch((cause: unknown) => setError(errorText(cause, "That did not reach kotrai.")));
  };

  const attach = () => {
    if (page) return setPage(null);
    void readThisPage().then(
      (read) => {
        setPage(read);
        setError("");
      },
      (cause: unknown) => setError(errorText(cause, "Could not read this page.")),
    );
  };

  return (
    <div className="chat">
      {openChat ? (
        <>
          <div className="chat-bar">
            <IconButton label="All chats" onClick={() => props.setOpenChat(null)}>
              <ArrowLeft />
            </IconButton>
            {status && <StatusDot status={status} />}
            <strong>{thread?.title ?? projection?.thread.title ?? "Chat"}</strong>
            <a
              className="icon"
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label="Open in kotrai"
            >
              <ExternalLink />
            </a>
          </div>
          {/* Reversed, so the scroller stays at the newest message without any script. */}
          <div className="scroll log">
            <div className="log-inner">
              {live?.view.partial && (
                <a className="hint" href={href} target="_blank" rel="noreferrer">
                  Earlier messages are in kotrai
                </a>
              )}
              {rows.map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  pendingId={thread?.pendingRuntimeRequest?.id}
                  answer={answer}
                />
              ))}
              {!projection && <p className="hint">{live?.error || "Loading…"}</p>}
              {status === "Failed" && thread?.lastError && rows.at(-1)?.type !== "error" && (
                <p className="error">{thread.lastError}</p>
              )}
              {running && !thread.pendingRuntimeRequest && (
                <p className="working">
                  <StatusDot status={status} />
                  {status}
                </p>
              )}
            </div>
          </div>
        </>
      ) : (
        <Recents server={server} host={props.host} setOpenChat={props.setOpenChat} />
      )}
      <div className="dock">
        {thread && <ApprovalNotice thread={thread} href={href} onDecline={decline} />}
        <TabNotice tabs={tabs} />
        {projection && live?.error && <p className="error">{live.error}</p>}
        {error && <p className="error">{error}</p>}
        {!openChat && (
          <div className="new-in">
            <span>New chat in</span>
            <Select
              aria-label="Project"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">No project</option>
              {server.shell?.projects
                .filter((project) => !project.archivedAt && project.title !== "No project")
                .map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
            </Select>
          </div>
        )}
        <PromptBox
          label="Message"
          placeholder={
            thread?.pendingRuntimeRequest?.kind === "user_input"
              ? "Type your answer"
              : "Message an agent"
          }
          value={text}
          onChange={setText}
          onSubmit={() => void send(text)}
          attached={
            page && (
              <div className="attached">
                <Globe aria-hidden />
                <span>
                  {hostOf(page.url)}
                  {page.selection ? ` · ${page.selection.length} characters selected` : ""}
                </span>
                <IconButton label="Remove page" onClick={() => setPage(null)}>
                  <X />
                </IconButton>
              </div>
            )
          }
        >
          <ModelPicker config={server.config} value={model} onChange={setPicked} />
          <button type="button" className="chip" aria-pressed={page !== null} onClick={attach}>
            <Globe aria-hidden />
            This page
          </button>
          <span className="grow" />
          {running && (
            <IconButton
              label="Stop"
              onClick={() =>
                void stop({ type: "stop", threadIds: [thread.id] }).then((told) =>
                  setError(told ? "" : STOP_FAILED),
                )
              }
            >
              <Square className="solid" />
            </IconButton>
          )}
          <button
            type="submit"
            className="send"
            aria-label="Send"
            disabled={!ready || sending || !text.trim()}
          >
            <ArrowUp />
          </button>
        </PromptBox>
        {model && isChatOnlyModel(model.model) && (
          <p className="hint">
            Chat only, no browser control. kotrai may hand a link or a request to act to an agent
            that can.
          </p>
        )}
      </div>
    </div>
  );
}
