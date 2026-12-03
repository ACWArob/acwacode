import { useNavigate } from "@tanstack/react-router";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { InboxIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useProject, useThreadProjection } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { firstUpdateSentence } from "./updates.logic";
import { canQuickReply, UpdateReplyForm } from "./UpdateReplyForm";
import { UpdateStatusBadge, UpdateSummary, UpdatesMessage } from "./UpdatesMessage";
import { type UpdateEntry, useUpdatesState } from "./useUpdates";

const PLACEHOLDER_HEIGHT = 96;

/** The part of an update that needs the thread's full detail, so it only mounts near the screen. */
function FeedBody({
  entry,
  replying,
  expanded,
  onExpandedChange,
  reserved,
}: {
  entry: UpdateEntry;
  replying: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  reserved: number;
}) {
  const { ref, thread, status } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const detail = useThreadProjection(ref)?.projection;
  if (!detail) {
    return (
      <p className="text-sm text-muted-foreground" style={{ minHeight: reserved }}>
        Loading latest message…
      </p>
    );
  }
  const pending = derivePendingThreadRequests(detail);
  const approval = pending.approvals[0];
  const question = pending.userInputs[0];
  const assistant = detail.visibleTurnItems.findLast(
    ({ item }) => item.type === "assistant_message" && item.text.trim(),
  )?.item;
  const request =
    approval?.detail ??
    approval?.reason ??
    question?.questions.map((item) => item.question).join(" ") ??
    (status === "Needs you" ? "Open the thread to respond." : "");
  return (
    <div className="space-y-3">
      {assistant?.type === "assistant_message" ? (
        <>
          {assistant.status === "completed" ? (
            <UpdateSummary
              threadRef={ref}
              messageKey={assistant.id}
              text={assistant.text}
              action={request}
            />
          ) : (
            <p className="text-sm font-medium">{firstUpdateSentence(assistant.text)}</p>
          )}
          <UpdatesMessage
            key={assistant.id}
            threadRef={ref}
            text={assistant.text}
            cwd={thread.worktreePath ?? project?.workspaceRoot}
            expanded={expanded}
            onExpandedChange={onExpandedChange}
            clamp={false}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No assistant message yet.</p>
      )}
      {request && (
        <p className="break-words rounded-lg border border-channel-claude/30 bg-channel-claude/5 p-3 text-sm">
          {request}
        </p>
      )}
      {replying && (
        <>
          {!canQuickReply(status, pending) && (
            <p className="text-sm text-muted-foreground">Open the thread to answer this one.</p>
          )}
          <UpdateReplyForm entry={entry} pending={pending} autoFocus />
        </>
      )}
    </div>
  );
}

function FeedUpdate({ entry }: { entry: UpdateEntry }) {
  const { ref, thread, status } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const dismiss = useUpdatesState((state) => state.dismiss);
  const navigate = useNavigate();
  const [near, setNear] = useState(false);
  const [replying, setReplying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // The body's last height, held while it is unloaded so scrolling doesn't jump.
  const [reserved, setReserved] = useState(PLACEHOLDER_HEIGHT);
  const body = useRef<HTMLDivElement>(null);
  const watch = useStableCallback((node: HTMLElement | null) => {
    if (!node) return;
    const observer = new IntersectionObserver(
      (changes) => {
        const visible = changes.at(-1)!.isIntersecting;
        if (!visible && body.current) setReserved(body.current.offsetHeight);
        setNear(visible);
      },
      { root: node.closest("main"), rootMargin: "100% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });

  return (
    <li ref={watch} className="space-y-3 rounded-2xl border bg-card p-4 text-card-foreground">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{project?.title ?? "Project"}</p>
          <h2 className="break-words text-sm font-semibold">{thread.title}</h2>
        </div>
        <UpdateStatusBadge status={status} />
      </div>
      <div ref={body}>
        {near || replying ? (
          <FeedBody
            entry={entry}
            replying={replying}
            expanded={expanded}
            onExpandedChange={setExpanded}
            reserved={reserved}
          />
        ) : (
          <div style={{ height: reserved }} />
        )}
      </div>
      <div className="flex flex-wrap gap-2 border-t pt-3">
        <Button
          size="sm"
          disabled={!canReply}
          aria-expanded={replying}
          onClick={() => setReplying(!replying)}
        >
          Reply
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            dismiss(entry);
            void navigate({ to: "/$environmentId/$threadId", params: ref });
          }}
        >
          Open
        </Button>
        <Button variant="ghost" size="sm" onClick={() => dismiss(entry)}>
          Seen
        </Button>
      </div>
    </li>
  );
}

/** Every unseen update in one scroll, most urgent first. */
export function UpdatesFeed({ entries }: { entries: readonly UpdateEntry[] }) {
  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
        <InboxIcon className="mx-auto mb-3 size-5" />
        <p>You’re caught up.</p>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {entries.map((entry) => (
        <FeedUpdate key={entry.key} entry={entry} />
      ))}
    </ul>
  );
}
