import { useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { ArrowLeftIcon, ArrowRightIcon, InboxIcon, Undo2Icon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { useStableCallback } from "../../hooks/useStableCallback";
import { newMessageId } from "../../lib/utils";
import { useProject, useThreadProjection } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { firstUpdateSentence } from "./updates.logic";
import { UpdateSummary, UpdatesMessage } from "./UpdatesMessage";
import { useUpdates, useUpdatesState } from "./useUpdates";

type Entry = ReturnType<typeof useUpdates>[number];

const statusColors = {
  "Needs you": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Failed: "bg-red-500/15 text-red-700 dark:text-red-300",
  Done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  Running: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  Logged: "bg-muted text-muted-foreground",
};

function UpdateCard({ entry, stacked }: { entry: Entry; stacked: boolean }) {
  const { ref, thread, status } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const detail = useThreadProjection(ref)?.projection;
  const pending = detail && derivePendingThreadRequests(detail);
  const approval = pending?.approvals[0];
  const question = pending?.userInputs[0];
  const assistant = detail?.visibleTurnItems.findLast(
    ({ item }) => item.type === "assistant_message" && item.text.trim(),
  )?.item;
  const action =
    approval?.detail ??
    approval?.reason ??
    question?.questions.map((item) => item.question).join(" ") ??
    (status === "Needs you" ? "Open the thread to respond." : "");
  const navigate = useNavigate();
  const dismiss = useUpdatesState((state) => state.dismiss);
  const [reply, setReply] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const start = useOrchestrationCommand(threadEnvironment.startTurn);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const [offset, setOffset] = useState(0);

  const focusCard = useStableCallback((node: HTMLElement | null) => {
    node?.focus({ preventScroll: true });
  });

  const open = () => {
    dismiss(entry);
    void navigate({
      to: "/$environmentId/$threadId",
      params: ref,
    });
  };
  const send = async () => {
    if (sending || !canReply) return;
    setSending(true);
    setError(null);
    const result = question
      ? await respond({
          environmentId: ref.environmentId,
          input: { threadId: ref.threadId, requestId: question.requestId, answers },
        })
      : await start({
          environmentId: ref.environmentId,
          input: {
            threadId: ref.threadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              text: reply.trim(),
              attachments: [],
            },
            modelSelection: thread.modelSelection,
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            dispatchMode: status === "Running" ? "queue" : "start",
            createdAt: new Date().toISOString(),
          },
        });
    setSending(false);
    if (result._tag === "Failure") {
      setError("Couldn’t send your reply. Try again or open the thread.");
      return;
    }
    setReply("");
    setAnswers({});
    dismiss(entry);
  };

  let replyFields: ReactNode = null;
  const quickQuestion =
    question &&
    (question.responseCapability === "live" || question.responseCapability === "message");
  if (!approval && canReply && detail && (quickQuestion || (!question && status !== "Needs you"))) {
    replyFields = (
      <form
        className="mt-5 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {quickQuestion ? (
          question.questions.map((item) => (
            <label key={item.id} className="block space-y-1 text-sm">
              <span>{item.question}</span>
              {item.multiSelect || item.allowCustomAnswer === false ? (
                <select
                  className="w-full rounded-lg border bg-background px-3 py-2"
                  multiple={item.multiSelect}
                  required
                  value={answers[item.id] ?? (item.multiSelect ? [] : "")}
                  onChange={(event) =>
                    setAnswers({
                      ...answers,
                      [item.id]: item.multiSelect
                        ? Array.from(event.target.selectedOptions, (option) => option.value)
                        : event.target.value,
                    })
                  }
                >
                  {!item.multiSelect && <option value="">Choose an answer</option>}
                  {item.options.map((option) => (
                    <option key={option.value ?? option.label} value={option.value ?? option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="w-full rounded-lg border bg-background px-3 py-2"
                  list={`update-answer-${item.id}`}
                  required
                  value={answers[item.id] ?? ""}
                  onChange={(event) => setAnswers({ ...answers, [item.id]: event.target.value })}
                />
              )}
              <datalist id={`update-answer-${item.id}`}>
                {item.options.map((option) => (
                  <option key={option.value ?? option.label} value={option.value ?? option.label}>
                    {option.label}
                  </option>
                ))}
              </datalist>
            </label>
          ))
        ) : (
          <textarea
            aria-label="Quick reply"
            placeholder="Quick reply…"
            rows={2}
            className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
            value={reply}
            onChange={(event) => setReply(event.target.value)}
          />
        )}
        <Button type="submit" size="sm" disabled={sending || (!quickQuestion && !reply.trim())}>
          {sending ? "Sending…" : "Send reply"}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="relative isolate pb-3">
      {stacked && (
        <div
          aria-hidden="true"
          className="absolute inset-x-3 inset-y-2 top-5 rounded-2xl border bg-muted shadow-sm"
        />
      )}
      <section
        aria-label="Thread update"
        className="relative rounded-2xl border bg-card text-card-foreground shadow-sm motion-safe:transition-transform motion-safe:duration-150"
        style={{
          transform: offset ? `translateX(${offset}px) rotate(${offset / 28}deg)` : undefined,
        }}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.repeat ||
            (event.target instanceof HTMLElement &&
              event.target.closest("button, input, textarea, select, [contenteditable=true]"))
          )
            return;
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            if (event.key === "Enter") open();
            else dismiss(entry);
          }
        }}
        tabIndex={0}
        ref={focusCard}
      >
        <div
          className="touch-pan-y select-none space-y-4 p-5 sm:p-7"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (gesture.current?.id === event.pointerId) {
              setOffset(Math.max(-95, Math.min(95, event.clientX - gesture.current.x)));
            }
          }}
          onLostPointerCapture={() => {
            gesture.current = null;
            setOffset(0);
          }}
          onPointerUp={(event) => {
            const origin = gesture.current;
            gesture.current = null;
            setOffset(0);
            if (!origin || origin.id !== event.pointerId) return;
            const dx = event.clientX - origin.x;
            if (Math.abs(dx) < 55 || Math.abs(dx) <= Math.abs(event.clientY - origin.y)) return;
            if (dx > 0) open();
            else dismiss(entry);
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="break-words text-sm text-muted-foreground">
              {project?.title ?? "Project"}
            </p>
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${statusColors[status]}`}
            >
              {status}
            </span>
          </div>
          <h2 className="break-words text-xl font-semibold tracking-tight">{thread.title}</h2>
          {assistant?.type === "assistant_message" &&
            (assistant.status === "completed" ? (
              <UpdateSummary
                threadRef={ref}
                messageKey={assistant.id}
                text={assistant.text}
                action={action}
              />
            ) : (
              <p className="text-sm font-medium">{firstUpdateSentence(assistant.text)}</p>
            ))}
          {status === "Needs you" && (
            <div className="rounded-lg border border-channel-claude/30 bg-channel-claude/5 p-3 text-sm">
              <p className="font-medium">
                {approval || thread.hasPendingApprovals ? "Approval requested" : "Answer requested"}
              </p>
              <p className="mt-1 line-clamp-3 break-words text-muted-foreground">
                {approval?.detail ??
                  approval?.reason ??
                  question?.questions.map((item) => item.question).join(" ") ??
                  "Open the thread to respond."}
              </p>
            </div>
          )}
        </div>
        <div className="px-5 pb-5 sm:px-7 sm:pb-7">
          {assistant?.type === "assistant_message" ? (
            <UpdatesMessage
              key={assistant.id}
              threadRef={ref}
              text={assistant.text}
              cwd={thread.worktreePath ?? project?.workspaceRoot}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {detail ? "No assistant message yet." : "Loading latest message…"}
            </p>
          )}
          {replyFields}
          <div className="mt-4 flex flex-wrap justify-between gap-2 border-t pt-4">
            <Button variant="outline" onClick={() => dismiss(entry)}>
              <ArrowLeftIcon /> Mark seen
            </Button>
            <Button onClick={open}>
              Open thread <ArrowRightIcon />
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

function CompactUpdate({ entry }: { entry: Entry }) {
  const [expanded, setExpanded] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "message" });
  const copy = async () => {
    setCopyError(false);
    setCopying(true);
    const atom = environmentThreadDetails.threadAtom(entry.ref);
    const ready = await waitForAtomValue({
      registry: appAtomRegistry,
      atom,
      predicate: (value) => value !== null,
      timeoutMs: 5_000,
    });
    const message = ready
      ? appAtomRegistry
          .get(atom)
          ?.projection.visibleTurnItems.findLast(
            ({ item }) => item.type === "assistant_message" && item.text.trim(),
          )?.item
      : null;
    if (message?.type === "assistant_message") copyToClipboard(message.text);
    else setCopyError(true);
    setCopying(false);
  };
  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          className="min-w-0 flex-1 truncate rounded text-left text-sm focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {entry.thread.title}
        </button>
        <Button variant="ghost" size="sm" disabled={copying} onClick={() => void copy()}>
          {copying ? "Copying…" : isCopied ? "Copied" : "Copy"}
        </Button>
      </div>
      {copyError && (
        <p role="alert" className="px-3 text-sm text-destructive">
          No message available to copy.
        </p>
      )}
      {expanded && <UpdateCard entry={entry} stacked={false} />}
    </li>
  );
}

function UpdateList({ title, entries }: { title: string; entries: readonly Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      <ul className="rounded-xl border border-border">
        {entries.map((entry) => (
          <CompactUpdate key={entry.key} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

export function UpdatesPage() {
  const updates = useUpdates();
  const undo = useUpdatesState((state) => state.undo);
  const restore = useUpdatesState((state) => state.restore);
  const attention = updates.filter(
    (update) => update.status === "Needs you" || update.status === "Failed",
  );
  const entry = attention[0];
  const toReview = updates.filter((update) => update.status !== "Logged").length;
  return (
    <main className="min-h-0 flex-1 overflow-auto scrollbar-gutter-both">
      <div className="mx-auto max-w-xl p-4 pt-8 sm:px-8 sm:pt-14">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Updates</h1>
            <p aria-live="polite" className="mt-1 text-sm text-muted-foreground">
              {toReview} {toReview === 1 ? "thread" : "threads"} to review
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={!undo} onClick={restore}>
            <Undo2Icon /> Undo seen
          </Button>
        </header>
        {entry ? (
          <UpdateCard key={entry.key} entry={entry} stacked={attention.length > 1} />
        ) : updates.length === 0 ? (
          <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
            <InboxIcon className="mx-auto mb-3 size-5" />
            <p>You’re caught up.</p>
          </div>
        ) : null}
        <UpdateList
          title="Finished"
          entries={updates.filter((update) => update.status === "Done")}
        />
        <UpdateList
          title="Running"
          entries={updates.filter((update) => update.status === "Running")}
        />
        <div className="text-muted-foreground">
          <UpdateList
            title="Logged"
            entries={updates.filter((update) => update.status === "Logged")}
          />
        </div>
      </div>
    </main>
  );
}
