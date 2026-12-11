import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { isChatOnlyModel } from "@t3tools/shared/chatOnlyModel";
import * as Effect from "effect/Effect";
import { Check, Copy, Globe, ListChecks, Search, Square } from "lucide-react";
import { useState } from "react";

import type { HostState, TaskTabs } from "../host.ts";
import { showTab } from "../messages.ts";
import { isRunning, statusLabel } from "../threads.ts";
import mark from "../../../../assets/kotrai/north-star-small.svg";
import { chatRows, type ChatRow, type ChatStep, recentChats } from "./chat.ts";
import { Composer } from "./Composer.tsx";
import { DRAFT_LABELS, type DraftKind, readDraft } from "./draft.ts";
import { type DraftActions, DraftCard } from "./DraftCard.tsx";
import { Markdown } from "./Markdown.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { rememberModel, useModelPrefs } from "./modelPrefs.ts";
import { startingSelection } from "./models.ts";
import { pendingQuestions, replyCommand } from "./replies.ts";
import { deliver, sendChat } from "./send.ts";
import { isSharingHere, type PanelTab, ShareChip } from "./ShareTab.tsx";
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
  readonly tab: PanelTab;
  readonly kotraiUrl: string;
  readonly openChat: ThreadId | null;
  readonly setOpenChat: (threadId: ThreadId) => void;
  /** The chat list is showing in place of the conversation. */
  readonly history: boolean;
  readonly drafts: DraftActions;
}

/** Keyed by chat, so a half-written message never follows you into another thread. */
export function ChatView(props: Props) {
  return (
    <div className="mode">
      {props.history && (
        <Recents server={props.server} host={props.host} setOpenChat={props.setOpenChat} />
      )}
      {/* Stays mounted behind the history, so a half-written message is still there. */}
      <div className="mode" hidden={props.history}>
        <Conversation key={props.openChat ?? "new"} {...props} />
      </div>
    </div>
  );
}

const ago = (at: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 60) return minutes < 1 ? "now" : `${minutes}m`;
  return minutes < 1_440 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1_440)}d`;
};

const needsUser = (host: HostState | undefined, threadId: ThreadId) =>
  host?.tasks[threadId]?.needsUser === true ||
  (host?.shared?.threadId === threadId && host.shared.use?.needsUser === true);

function Welcome() {
  return (
    <div className="scroll greeting">
      <img src={mark} alt="" />
      <h1>What can I help with?</h1>
      <p>Ask anything, share this tab to ask about it, or have an agent work in your browser.</p>
    </div>
  );
}

function Recents(props: Pick<Props, "server" | "host" | "setOpenChat">) {
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const { shell } = props.server;
  const chats = shell ? recentChats(shell, query, SHOWN_CHATS) : [];
  if (shell && shell.threads.length === 0) return <p className="scroll hint">No chats yet.</p>;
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
              <StatusDot status={statusLabel(thread, needsUser(props.host, thread.id))} />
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

/** A reply's words, with any draft in it as a card to edit and start. */
function ReplyBody(props: {
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
  readonly server: Server;
  readonly drafts: DraftActions;
}) {
  const reply = readDraft(props.text);
  if (reply.type === "none" || reply.type === "unreadable") {
    return (
      <>
        <Markdown text={props.text} />
        {reply.type === "unreadable" && (
          <p className="error">kotrai could not read that draft. Ask the agent to send it again.</p>
        )}
      </>
    );
  }
  const writing = props.streaming ? (
    <p className="working">
      <ListChecks aria-hidden />
      Drafting…
    </p>
  ) : null;
  return (
    <>
      {reply.before && <Markdown text={reply.before} />}
      {reply.type === "open"
        ? (writing ?? (
            <p className="error">The draft was cut off. Ask the agent to send it again.</p>
          ))
        : (writing ?? (
            <DraftCard
              id={props.id}
              proposed={reply.proposed}
              server={props.server}
              actions={props.drafts}
            />
          ))}
      {reply.type === "draft" && reply.after && <Markdown text={reply.after} />}
    </>
  );
}

function Reply(props: Parameters<typeof ReplyBody>[0]) {
  const { text, streaming } = props;
  const [copied, setCopied] = useState<boolean>();
  const copy = () =>
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(undefined), 1_500);
      },
      () => setCopied(false),
    );
  return (
    <div className="reply">
      <ReplyBody {...props} />
      {!streaming && (
        <IconButton
          label={copied === undefined ? "Copy reply" : copied ? "Copied" : "Could not copy"}
          onClick={copy}
        >
          {copied ? <Check /> : <Copy />}
        </IconButton>
      )}
    </div>
  );
}

function Row(props: {
  readonly row: ChatRow;
  readonly pendingId: string | undefined;
  readonly answer: (text: string) => void;
  readonly server: Server;
  readonly drafts: DraftActions;
}) {
  const { row } = props;
  switch (row.type) {
    case "user":
      return (
        <div className="bubble">
          {row.draft && <span className="asked">{DRAFT_LABELS[row.draft]}</span>}
          {row.text && <p>{row.text}</p>}
          {row.context.map(({ id, label }) => (
            <span key={id} className="page-tag">
              {label}
            </span>
          ))}
          {row.page && (
            <a className="page-tag" href={row.page.url} target="_blank" rel="noreferrer">
              <Globe aria-hidden />
              <span>{row.page.title || row.page.url.replace(/^https?:\/\//, "")}</span>
              {row.page.quoted > 0 && ` · ${row.page.quoted} characters selected`}
            </a>
          )}
        </div>
      );
    case "agent":
      return (
        <Reply
          id={row.id}
          text={row.text}
          streaming={row.streaming}
          server={props.server}
          drafts={props.drafts}
        />
      );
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
  const [text, write] = useState("");
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [projectId, setProjectId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const prefs = useModelPrefs();
  /** The agent shown when a new chat's words were begun, so a pick elsewhere cannot swap it. */
  const [held, setHeld] = useState<ModelSelection | null>(null);
  const model =
    picked ?? thread?.modelSelection ?? held ?? startingSelection(server.config, prefs.last);
  const setText = (value: string) => {
    setHeld(value ? (held ?? model) : null);
    write(value);
  };
  const tabs = openChat ? props.host?.tasks[openChat] : undefined;
  const status = thread ? statusLabel(thread, needsUser(props.host, thread.id)) : "";
  const sharing = isSharingHere(props.host, props.tab);
  const running = thread !== undefined && isRunning(thread);
  const projection = live?.view.projection ?? null;
  const rows = chatRows(projection, openChat ? props.host?.actions?.[openChat] : undefined);
  const href = `${props.kotraiUrl}/${openChat}`;
  const ready = server.client && model && (!openChat || (thread && projection));
  const answering = thread && pendingQuestions(thread, projection ?? undefined).length > 0;

  const dispatch = async (command: OrchestrationV2Command) => {
    await Effect.runPromise(server.client![ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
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

  const send = async (draft?: DraftKind) => {
    if (!text.trim() || !ready || sending) return false;
    setSending(true);
    try {
      const threadId = await sendChat({
        server,
        host: props.host,
        tab: props.tab,
        chat: thread ? { thread, projection: projection ?? undefined } : null,
        text,
        model,
        projectId,
        ...(draft ? { draft } : {}),
      });
      setText("");
      setError("");
      props.setOpenChat(threadId);
      return true;
    } catch (cause) {
      setError(errorText(cause, "That did not reach kotrai."));
      return false;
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

  return (
    <>
      {openChat ? (
        <>
          <p className="chat-title">
            {status && <StatusDot status={status} />}
            <span>{thread?.title ?? projection?.thread.title ?? "Chat"}</span>
          </p>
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
                  server={server}
                  drafts={props.drafts}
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
        <Welcome />
      )}
      <div className="dock">
        {thread && <ApprovalNotice thread={thread} href={href} onDecline={decline} />}
        <TabNotice tabs={tabs} />
        {projection && live?.error && <p className="error">{live.error}</p>}
        {error && <p className="error">{error}</p>}
        <Composer
          label="Message"
          placeholder={
            thread?.pendingRuntimeRequest?.kind === "user_input"
              ? "Type your answer"
              : "Message an agent"
          }
          value={text}
          onChange={setText}
          onSubmit={() => void send()}
          sendLabel="Send"
          canSend={Boolean(ready && !sending && text.trim())}
          // A draft is a request of its own, not something to slip into a run or an answer.
          onDraft={running || answering ? undefined : send}
          chip={
            <ShareChip
              host={props.host}
              tab={props.tab}
              onError={setError}
              disabled={sending || Boolean(answering)}
            />
          }
          actions={
            running && (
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
            )
          }
        >
          <ModelPicker
            config={server.config}
            value={model}
            onChange={(selection) => {
              setPicked(selection);
              void rememberModel(selection);
            }}
          />
          {!openChat && (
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
          )}
        </Composer>
        {model && isChatOnlyModel(model.model) && (
          <p className="hint">
            {sharing
              ? "Chat only: it gets the shared tab's text but cannot act. kotrai may hand a request to act to an agent that can use the tab."
              : "Chat only, no browser control. kotrai may hand a link or a request to act to an agent that can."}
          </p>
        )}
      </div>
    </>
  );
}
