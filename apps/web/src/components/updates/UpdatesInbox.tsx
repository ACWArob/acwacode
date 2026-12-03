import { useNavigate } from "@tanstack/react-router";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { InboxIcon } from "lucide-react";
import { useRef, useState } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProject, useThreadProjection } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { Button } from "../ui/button";
import {
  type InboxTarget,
  mentionHandle,
  planInboxSend,
  resolveInboxReply,
  routeInboxReply,
} from "./inbox.logic";
import { UpdateStatusBadge, UpdatesMessage } from "./UpdatesMessage";
import { type UpdateEntry, useUpdateReply, useUpdatesState } from "./useUpdates";

// Every message shown holds its thread's full detail open, so the stream stays short.
const SHOWN = 10;

const loadedProjection = (entry: UpdateEntry) =>
  appAtomRegistry.get(environmentThreadDetails.threadAtom(entry.ref))?.projection;

function inboxTargets(waiting: readonly UpdateEntry[]): InboxTarget[] {
  return waiting.map((entry, index) => {
    const shown = index < SHOWN;
    const projection = shown ? loadedProjection(entry) : undefined;
    const pending = projection && derivePendingThreadRequests(projection);
    return {
      key: entry.key,
      title: entry.thread.title,
      shown,
      ask: pending && [...pending.approvals, ...pending.userInputs].map((r) => r.requestId).join(),
    };
  });
}

function InboxMessage({
  entry,
  replying,
  onReply,
}: {
  entry: UpdateEntry;
  replying: boolean;
  onReply: () => void;
}) {
  const { ref, thread, status } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const detail = useThreadProjection(ref)?.projection;
  const pending = detail && derivePendingThreadRequests(detail);
  const approval = pending?.approvals[0];
  const questions = pending?.userInputs[0]?.questions;
  const assistant = detail?.visibleTurnItems.findLast(
    ({ item }) => item.type === "assistant_message" && item.text.trim(),
  )?.item;
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const dismiss = useUpdatesState((state) => state.dismiss);
  const navigate = useNavigate();
  return (
    <li
      aria-current={replying || undefined}
      className="space-y-3 rounded-2xl border bg-card p-4 text-card-foreground aria-current:border-ring"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{project?.title ?? "Project"}</p>
          <h2 className="break-words text-sm font-semibold">{thread.title}</h2>
          <p className="truncate text-xs text-muted-foreground">@{mentionHandle(thread.title)}</p>
        </div>
        <UpdateStatusBadge status={status} />
      </div>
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
      {status === "Needs you" && (
        <div className="space-y-1 rounded-lg border border-channel-claude/30 bg-channel-claude/5 p-3 text-sm break-words">
          {questions ? (
            questions.map((question) => (
              <p key={question.id}>
                {question.question}
                {question.options.length > 0 && (
                  <span className="block text-muted-foreground">
                    {question.options.map((option) => option.label).join(" · ")}
                  </span>
                )}
              </p>
            ))
          ) : (
            <p>{approval?.detail ?? approval?.reason ?? "Open the thread to respond."}</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!canReply} onClick={onReply}>
          Reply
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigate({ to: "/$environmentId/$threadId", params: ref })}
        >
          Open thread
        </Button>
        <Button variant="ghost" size="sm" onClick={() => dismiss(entry)}>
          Mark seen
        </Button>
      </div>
    </li>
  );
}

/** One stream of everything waiting on the user, answered in place. */
export function UpdatesInbox({ entries }: { entries: readonly UpdateEntry[] }) {
  const waiting = entries
    .filter((entry) => entry.status === "Needs you" || entry.status === "Failed")
    .toSorted((a, b) => a.at - b.at);
  const shown = waiting.slice(0, SHOWN);
  const [replyKey, setReplyKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Array<{ id: number; title: string; text: string }>>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  // The threads as they were when this reply was started.
  const listed = useRef<readonly InboxTarget[]>([]);
  // Takes the current state of one thread, keeping the others as the reply first saw them.
  const relist = (key: string) => {
    const now = inboxTargets(waiting).filter((target) => target.key === key);
    listed.current = [...listed.current.filter((target) => target.key !== key), ...now];
  };
  const commands = useUpdateReply();
  const dismiss = useUpdatesState((state) => state.dismiss);
  const replyingTo = shown.find((entry) => entry.key === replyKey);

  const send = async () => {
    if (sending || !draft.trim()) return;
    const now = inboxTargets(waiting);
    const route = resolveInboxReply(draft, replyKey, listed.current, now);
    if ("error" in route) {
      // Having been told, the user can send again to the thread as it is now.
      const named = routeInboxReply(draft, replyKey, now);
      if ("key" in named) relist(named.key);
      return setError(route.error);
    }
    const entry = shown.find((candidate) => candidate.key === route.key)!;
    const projection = loadedProjection(entry)!;
    const plan = planInboxSend(route.text, entry.thread, derivePendingThreadRequests(projection));
    if (plan.kind === "blocked") return setError(plan.reason);
    setSending(true);
    setError(null);
    const result =
      plan.kind === "answer"
        ? await commands.answer(entry, plan.requestId, plan.answers)
        : await commands.startTurn(entry, route.text);
    setSending(false);
    if (result._tag === "Failure") {
      return setError("Couldn’t send your reply. Try again or open the thread.");
    }
    setSent((previous) => [
      ...previous,
      { id: previous.length, title: entry.thread.title, text: route.text },
    ]);
    // Anything typed while this was sending stays.
    setDraft((current) => (current === draft ? "" : current));
    setReplyKey((current) => (current === entry.key ? null : current));
    dismiss(entry);
  };

  return (
    <>
      {shown.length === 0 && (
        <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
          <InboxIcon className="mx-auto mb-3 size-5" />
          <p>Nothing needs you.</p>
        </div>
      )}
      <ul className="space-y-3">
        {shown.map((entry) => (
          <InboxMessage
            key={entry.key}
            entry={entry}
            replying={entry.key === replyKey}
            onReply={() => {
              setReplyKey(entry.key);
              relist(entry.key);
              setError(null);
              input.current?.focus();
            }}
          />
        ))}
      </ul>
      {waiting.length > shown.length && (
        <p className="mt-3 text-center text-sm text-muted-foreground">
          {waiting.length - shown.length} more appear as you clear these.
        </p>
      )}
      <ul aria-label="Sent replies" aria-live="polite" className="mt-3 space-y-2">
        {sent.map((reply) => (
          <li key={reply.id} className="ml-8 rounded-2xl bg-muted px-4 py-2 text-sm">
            <p className="truncate text-xs text-muted-foreground">You → {reply.title}</p>
            <p className="whitespace-pre-wrap break-words">{reply.text}</p>
          </li>
        ))}
      </ul>
      <form
        className="sticky bottom-0 mt-3 border-t bg-background pb-safe"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="space-y-2 py-3">
          {replyingTo && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <p className="truncate">Replying to {replyingTo.thread.title}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => setReplyKey(null)}>
                Cancel
              </Button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              ref={input}
              aria-label="Inbox reply"
              placeholder="Reply, or start with @thread"
              rows={2}
              className="min-w-0 flex-1 resize-none rounded-lg border bg-background px-3 py-2 text-base sm:text-sm"
              value={draft}
              onChange={(event) => {
                if (!draft) listed.current = inboxTargets(waiting);
                setDraft(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <Button type="submit" disabled={sending || !draft.trim()}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </form>
    </>
  );
}
