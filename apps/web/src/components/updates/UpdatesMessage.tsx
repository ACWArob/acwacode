import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { serverEnvironment } from "../../state/server";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { firstUpdateSentence, type UpdateStatus } from "./updates.logic";

const statusColors: Record<UpdateStatus, string> = {
  "Needs you": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Failed: "bg-red-500/15 text-red-700 dark:text-red-300",
  Done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  Running: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  Logged: "bg-muted text-muted-foreground",
};

export function UpdateStatusBadge({ status }: { status: UpdateStatus }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${statusColors[status]}`}
    >
      {status}
    </span>
  );
}

export function UpdateSummary({
  threadRef,
  messageKey,
  text,
  action,
}: {
  threadRef: ScopedThreadRef;
  messageKey: string;
  text: string;
  action: string;
}) {
  const result = useAtomValue(
    serverEnvironment.summarizeUpdate({
      environmentId: threadRef.environmentId,
      input: {
        messageKey: messageKey.slice(0, 256),
        text: text.slice(0, 6000),
        action: action.slice(0, 500),
      },
    }),
  );
  const summary = AsyncResult.getOrElse(result, () => null);
  return <p className="text-sm font-medium">{summary ?? firstUpdateSentence(text)}</p>;
}

export function UpdatesMessage({
  threadRef,
  text,
  cwd,
  clamp = true,
  ...controlled
}: {
  threadRef: ScopedThreadRef;
  text: string;
  cwd: string | undefined;
  /** Whether the full message scrolls in a fixed box or takes its own height. */
  clamp?: boolean;
  /** Set both to keep "Read more" open across remounts. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [ownExpanded, setOwnExpanded] = useState(false);
  const expanded = controlled.expanded ?? ownExpanded;
  const setExpanded = controlled.onExpandedChange ?? setOwnExpanded;
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "message" });
  const preview = text.trim().split("\n").slice(0, 3).join("\n").slice(0, 320);
  const canExpand = preview !== text.trim();
  return (
    <div className="space-y-2">
      <div className={expanded && clamp ? "max-h-72 overflow-auto" : undefined}>
        <ChatMarkdown
          text={expanded ? text : preview}
          cwd={cwd}
          threadRef={threadRef}
          environmentId={threadRef.environmentId}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {canExpand && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Read less" : "Read more"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => copyToClipboard(text)}>
          {isCopied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
