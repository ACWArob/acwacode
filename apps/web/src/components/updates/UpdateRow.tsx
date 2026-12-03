import { useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { type ReactNode, useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadProjection } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { updateDetail } from "./updateDetail";
import { canQuickReply, UpdateReplyForm } from "./UpdateReplyForm";
import { UpdateHeader, UpdateText } from "./UpdatesMessage";
import { leaveTarget, Pressable, slideAway } from "./UpdatesMotion";
import { type UpdateEntry, useUpdatesState } from "./useUpdates";

const PLACEHOLDER_HEIGHT = 96;

/** How loud a row is: waiting on the user, broken, or just news. */
export type UpdateTone = "needs" | "failed" | "calm";

const surfaces: Record<UpdateTone, string> = {
  needs: "space-y-3 rounded-2xl border border-warning/40 bg-warning/6 p-4 shadow-sm sm:p-5",
  failed: "space-y-3 rounded-xl border border-destructive/25 bg-card p-4",
  calm: "space-y-2 px-4 py-3",
};

/** The part of a row that needs the thread's full detail, so it only mounts near the screen. */
function RowBody({
  entry,
  tone,
  replying,
  expanded,
  onExpandedChange,
  onSent,
  reserved,
  actions,
}: {
  entry: UpdateEntry;
  tone: UpdateTone;
  replying: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSent: () => void;
  reserved: number;
  actions: ReactNode;
}) {
  const projection = useThreadProjection(entry.ref)?.projection;
  if (!projection) {
    return (
      <div className="flex flex-col justify-between gap-2" style={{ minHeight: reserved }}>
        <p className="text-sm text-muted-foreground">Loading message…</p>
        <div className="flex justify-end gap-1">{actions}</div>
      </div>
    );
  }
  const { pending, message, request } = updateDetail(entry.status, projection);
  return (
    <div className="motion-safe:transition-opacity motion-safe:duration-150 motion-safe:starting:opacity-0">
      <UpdateText
        entry={entry}
        message={message}
        {...(request ? { request } : {})}
        prominent={tone === "needs"}
        actions={actions}
        expanded={expanded}
        onExpandedChange={onExpandedChange}
      />
      <Collapsible open={replying}>
        <CollapsiblePanel>
          <div className="space-y-2 px-0.5 pb-0.5 pt-3">
            {!canQuickReply(entry.status, pending) && (
              <p className="text-sm text-muted-foreground">Open the thread to answer this one.</p>
            )}
            <UpdateReplyForm entry={entry} pending={pending} onSent={onSent} autoFocus />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

export function UpdateRow({ entry, tone }: { entry: UpdateEntry; tone: UpdateTone }) {
  const { ref } = entry;
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const dismiss = useUpdatesState((state) => state.dismiss);
  const navigate = useNavigate();
  const [near, setNear] = useState(false);
  const replying = useUpdatesState((state) => state.rows[entry.key]?.replying ?? false);
  const expanded = useUpdatesState((state) => state.rows[entry.key]?.expanded ?? false);
  const editRow = useUpdatesState((state) => state.editRow);
  // The body's last height, held while it is unloaded so scrolling doesn't jump.
  const [reserved, setReserved] = useState(PLACEHOLDER_HEIGHT);
  const row = useRef<HTMLLIElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const watch = useStableCallback((node: HTMLLIElement | null) => {
    row.current = node;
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
  const leave = () =>
    slideAway(row.current ? [leaveTarget(row.current)] : [], () => dismiss(entry));
  const quiet = tone === "calm";

  const size = quiet ? "xs" : "sm";
  const actions = (
    <>
      <Pressable>
        <Button
          variant={tone === "needs" ? "default" : quiet ? "ghost" : "outline"}
          size={size}
          disabled={!canReply}
          aria-expanded={replying}
          onClick={() => editRow(entry.key, { replying: !replying })}
        >
          Reply
        </Button>
      </Pressable>
      <Pressable>
        <Button
          variant={quiet ? "ghost" : "outline"}
          size={size}
          onClick={() => {
            dismiss(entry);
            void navigate({ to: "/$environmentId/$threadId", params: ref });
          }}
        >
          Open
        </Button>
      </Pressable>
      <Pressable>
        <Button variant={quiet ? "outline" : "ghost"} size={size} onClick={leave}>
          Seen
        </Button>
      </Pressable>
    </>
  );

  return (
    <li
      ref={watch}
      data-update-row
      className="motion-safe:transition-opacity motion-safe:duration-150 motion-safe:starting:opacity-0"
    >
      <div className={surfaces[tone]}>
        <UpdateHeader entry={entry} grouped={quiet} />
        <div ref={body}>
          {near || replying ? (
            <RowBody
              entry={entry}
              tone={tone}
              replying={replying}
              expanded={expanded}
              onExpandedChange={(expanded) => editRow(entry.key, { expanded })}
              onSent={leave}
              reserved={reserved}
              actions={actions}
            />
          ) : (
            <div style={{ height: reserved }} />
          )}
        </div>
      </div>
    </li>
  );
}
