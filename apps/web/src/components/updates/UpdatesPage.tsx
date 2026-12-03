import { useNavigate, useSearch } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCheckIcon,
  InboxIcon,
  MaximizeIcon,
  Undo2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadProjection } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { updateDetail } from "./updateDetail";
import { isFinishedUpdate } from "./updates.logic";
import { UpdateReplyForm } from "./UpdateReplyForm";
import { UpdatesFeed } from "./UpdatesFeed";
import { UpdatesFocus } from "./UpdatesFocus";
import { UpdatesInbox } from "./UpdatesInbox";
import { UpdateHeader, UpdateText } from "./UpdatesMessage";
import { Pressable, slideAway } from "./UpdatesMotion";
import { type UpdateEntry, useUpdates, useUpdatesState } from "./useUpdates";

function UpdateCard({
  entry,
  stacked,
  focusMode,
}: {
  entry: UpdateEntry;
  stacked: boolean;
  focusMode: boolean;
}) {
  const { ref, status } = entry;
  const projection = useThreadProjection(ref)?.projection;
  const detail = projection && updateDetail(status, projection);
  const navigate = useNavigate();
  const dismiss = useUpdatesState((state) => state.dismiss);
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const expanded = useUpdatesState((state) => state.rows[entry.key]?.expanded ?? false);
  const editRow = useUpdatesState((state) => state.editRow);
  const card = useRef<HTMLDivElement>(null);

  const focusCard = useStableCallback((node: HTMLElement | null) => {
    // The next card mounting behind focus mode must not take its keyboard.
    if (!focusMode) node?.focus({ preventScroll: true });
  });

  const leave = () => slideAway(card.current ? [card.current] : [], () => dismiss(entry));
  const open = () => {
    dismiss(entry);
    void navigate({
      to: "/$environmentId/$threadId",
      params: ref,
    });
  };

  return (
    <div ref={card} className="relative isolate pb-3">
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
            else leave();
          }
        }}
        tabIndex={0}
        ref={focusCard}
      >
        <div
          className="touch-pan-y select-none space-y-3 p-5 sm:p-7"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            // Capturing the pointer would swallow clicks on anything pressable inside.
            // Dragging across the full message selects its text instead of swiping the card.
            if (
              (event.target as Element).closest(
                "button, a, input, textarea, select, [data-update-full]",
              )
            )
              return;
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
            else leave();
          }}
        >
          <UpdateHeader entry={entry} />
          {detail ? (
            <UpdateText
              entry={entry}
              message={detail.message}
              {...(detail.request ? { request: detail.request } : {})}
              prominent
              expanded={expanded}
              onExpandedChange={(expanded) => editRow(entry.key, { expanded })}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Loading message…</p>
          )}
        </div>
        <div className="px-5 pb-5 sm:px-7 sm:pb-7">
          {canReply && detail && (
            <div className="mb-4 has-[>form[hidden]]:hidden">
              <UpdateReplyForm entry={entry} pending={detail.pending} onSent={leave} />
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
            <Pressable>
              <Button variant="outline" onClick={leave}>
                <ArrowLeftIcon /> Seen
              </Button>
            </Pressable>
            <Pressable>
              <Button onClick={open}>
                Open thread <ArrowRightIcon />
              </Button>
            </Pressable>
          </div>
        </div>
      </section>
    </div>
  );
}

const needsAttention = (entry: UpdateEntry) =>
  entry.status === "Needs you" || entry.status === "Failed";

const summaryParts = [
  ["Needs you", "need you"],
  ["Failed", "failed"],
  ["Done", "finished"],
  ["Running", "running"],
] as const;

export function UpdatesPage() {
  const updates = useUpdates();
  const undo = useUpdatesState((state) => state.undo);
  const restore = useUpdatesState((state) => state.restore);
  const dismiss = useUpdatesState((state) => state.dismiss);
  const view = useUpdatesState((state) => state.view);
  const setView = useUpdatesState((state) => state.setView);
  const page = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const focusMode = useSearch({
    from: "/_chat/updates",
    select: (search) => search.focus ?? false,
  });
  const setFocusMode = (focus: boolean) =>
    void navigate({ to: "/updates", search: focus ? { focus } : {}, replace: !focus });
  const finished = updates.filter(isFinishedUpdate);
  const attention = updates.filter(needsAttention);
  const entry = attention[0];
  const summary = summaryParts
    .map(([status, label]) => {
      const count = updates.filter((update) => update.status === status).length;
      return count > 0 ? `${count} ${label}` : "";
    })
    .filter(Boolean)
    .join(" · ");
  const caughtUp = (
    <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
      <InboxIcon className="mx-auto mb-3 size-5" />
      <p>You’re caught up. New replies from your agents show up here.</p>
    </div>
  );
  return (
    <main
      ref={page}
      className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-gutter-both"
    >
      <div className="mx-auto max-w-2xl p-4 pt-8 sm:px-8 sm:pt-12">
        <header className="mb-8 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Updates</h1>
              <p aria-live="polite" className="mt-1 text-sm tabular-nums text-muted-foreground">
                {summary || "Nothing waiting"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Pressable>
                <Button variant="outline" size="sm" onClick={() => setFocusMode(true)}>
                  <MaximizeIcon /> Focus
                </Button>
              </Pressable>
              <ToggleGroup
                aria-label="Updates view"
                value={[view]}
                onValueChange={(next) => {
                  if (next[0] === "feed" || next[0] === "cards" || next[0] === "inbox") {
                    setView(next[0]);
                  }
                }}
              >
                <Toggle value="feed">Feed</Toggle>
                <Toggle value="cards">Cards</Toggle>
                <Toggle value="inbox">Inbox</Toggle>
              </ToggleGroup>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Pressable>
              <Button
                variant="outline"
                size="sm"
                disabled={finished.length === 0}
                onClick={() =>
                  slideAway(
                    [
                      ...(page.current?.querySelectorAll<HTMLElement>("[data-update-finished]") ??
                        []),
                    ],
                    () => dismiss(...finished),
                  )
                }
              >
                <CheckCheckIcon /> Mark all finished as seen
              </Button>
            </Pressable>
            <Pressable>
              <Button variant="ghost" size="sm" disabled={!undo} onClick={restore}>
                <Undo2Icon /> Undo seen
              </Button>
            </Pressable>
          </div>
        </header>
        {view === "inbox" ? (
          <UpdatesInbox entries={updates} />
        ) : updates.length === 0 ? (
          caughtUp
        ) : view === "feed" ? (
          <UpdatesFeed entries={updates} />
        ) : (
          <div className="space-y-8">
            {entry && (
              <UpdateCard
                key={entry.key}
                entry={entry}
                stacked={attention.length > 1}
                focusMode={focusMode}
              />
            )}
            <UpdatesFeed entries={updates.filter((update) => !needsAttention(update))} />
          </div>
        )}
      </div>
      <UpdatesFocus entries={updates} open={focusMode} onClose={() => setFocusMode(false)} />
    </main>
  );
}
