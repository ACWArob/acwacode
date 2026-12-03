import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useProject } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { headlineAndPreview, type UpdateStatus } from "./updates.logic";
import { Pressable } from "./UpdatesMotion";
import type { UpdateEntry } from "./useUpdates";

const statusVariants = {
  "Needs you": "warning",
  Failed: "error",
  Done: "success",
  Running: "info",
  Logged: "secondary",
} as const satisfies Record<UpdateStatus, string>;

function UpdateTime({ at }: { at: string }) {
  const time = useRelativeTimeState(at);
  if (time.status !== "relative") return null;
  return (
    <time dateTime={at} className="shrink-0 tabular-nums">
      {time.suffix ? `${time.value} ${time.suffix}` : time.value}
    </time>
  );
}

/** Where an update came from and when, with its status. A project group already names the former. */
export function UpdateHeader({
  entry,
  grouped,
  titled,
}: {
  entry: UpdateEntry;
  grouped?: boolean;
  /** The thread's title is already a heading nearby. */
  titled?: boolean;
}) {
  const { ref, thread, status } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {!grouped && (
          <>
            <span className={`truncate font-medium ${titled ? "" : "max-w-2/5 shrink-0"}`}>
              {project?.title ?? "Project"}
            </span>
            <span aria-hidden="true">·</span>
          </>
        )}
        {!titled && (
          <>
            <span className="truncate">{thread.title}</span>
            <span aria-hidden="true">·</span>
          </>
        )}
        <UpdateTime at={thread.updatedAt} />
      </p>
      <Badge variant={statusVariants[status]}>{status}</Badge>
    </div>
  );
}

export interface UpdateMessageSource {
  readonly id: string;
  readonly text: string;
  readonly status: string;
}

interface UpdateTextProps {
  entry: UpdateEntry;
  message: UpdateMessageSource | undefined;
  /** What the agent is asking for; it takes the headline when present. */
  request?: string;
  prominent?: boolean;
  /** Buttons that share the line with "Read more". */
  actions?: ReactNode;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

function TextBody({
  entry,
  message,
  prominent,
  actions,
  expanded,
  onExpandedChange,
  headline,
  preview,
}: UpdateTextProps & { headline: string; preview: string }) {
  const { ref, thread } = entry;
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "message" });
  const full = message?.text.trim() ?? "";
  // A link is only clickable in the full message.
  const canExpand = full.includes("\n") || full.length > 160 || /\]\(|https?:\/\//.test(full);
  return (
    <div>
      <p
        className={
          prominent
            ? "text-balance break-words text-lg font-semibold leading-snug"
            : "break-words text-sm font-medium leading-snug"
        }
      >
        {headline}
      </p>
      <Collapsible open={!expanded}>
        <CollapsiblePanel>
          {preview && (
            <p className="line-clamp-3 break-words pt-1 text-sm leading-relaxed text-muted-foreground">
              {preview}
            </p>
          )}
        </CollapsiblePanel>
      </Collapsible>
      <Collapsible open={expanded}>
        <CollapsiblePanel>
          <div data-update-full className="select-text pt-2">
            <ChatMarkdown
              text={full}
              cwd={thread.worktreePath ?? project?.workspaceRoot}
              threadRef={ref}
              environmentId={ref.environmentId}
            />
          </div>
        </CollapsiblePanel>
      </Collapsible>
      {(message || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="-ml-2 flex gap-1 text-muted-foreground">
            {canExpand && (
              <Pressable>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-expanded={expanded}
                  onClick={() => onExpandedChange(!expanded)}
                >
                  {expanded ? "Read less" : "Read more"}
                </Button>
              </Pressable>
            )}
            {message && (
              <Pressable>
                <Button variant="ghost" size="xs" onClick={() => copyToClipboard(message.text)}>
                  {isCopied ? "Copied" : "Copy"}
                </Button>
              </Pressable>
            )}
          </div>
          {actions && <div className="ml-auto flex flex-wrap gap-1">{actions}</div>}
        </div>
      )}
    </div>
  );
}

/** The local model's plain-English line for a finished reply, once there is one. */
function useSummary(entry: UpdateEntry, message: UpdateMessageSource) {
  const result = useAtomValue(
    serverEnvironment.summarizeUpdate({
      environmentId: entry.ref.environmentId,
      input: {
        messageKey: message.id.slice(0, 256),
        text: message.text.slice(0, 6000),
        action: "",
      },
    }),
  );
  // The summary is shown as plain text, so inline code marks would show up literally.
  return AsyncResult.getOrElse(result, () => null)?.replaceAll("`", "");
}

/** The headline is the summary, or the message's first sentence. */
function SummarizedText(props: UpdateTextProps & { message: UpdateMessageSource }) {
  const summary = useSummary(props.entry, props.message);
  const own = headlineAndPreview(props.message.text);
  return summary ? (
    <TextBody {...props} headline={summary} preview={`${own.headline} ${own.preview}`.trim()} />
  ) : (
    <TextBody {...props} {...own} />
  );
}

function SummaryLine({ entry, message }: { entry: UpdateEntry; message: UpdateMessageSource }) {
  return useSummary(entry, message) ?? headlineAndPreview(message.text).headline;
}

/** One plain-English line to go above a full message. */
export function UpdateHeadline({
  entry,
  message,
}: {
  entry: UpdateEntry;
  message: UpdateMessageSource | undefined;
}) {
  if (message?.status === "completed") return <SummaryLine entry={entry} message={message} />;
  return headlineAndPreview(message?.text ?? "").headline || "No message yet.";
}

/** Headline, the first lines of the message, and the rest behind "Read more". */
export function UpdateText(props: UpdateTextProps) {
  const { message, request } = props;
  if (!request && message?.status === "completed") {
    return <SummarizedText {...props} message={message} />;
  }
  const own = headlineAndPreview(message?.text ?? "");
  return request ? (
    <TextBody {...props} headline={request} preview={`${own.headline} ${own.preview}`.trim()} />
  ) : (
    <TextBody {...props} headline={own.headline || "No message yet."} preview={own.preview} />
  );
}
