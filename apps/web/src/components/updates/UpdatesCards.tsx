import { useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, InboxIcon, XIcon } from "lucide-react";
import { type ReactNode, type TouchEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  readThreadShell,
  useProject,
  useThreadProjection,
  useThreadStatus,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  type ContinuePlan,
  type CardAction,
  cardDeck,
  currentReply,
  keyAction,
  planContinue,
  swipeAction,
  threadMoved,
} from "./cards.logic";
import { undoToast } from "./undoToast";
import { updateDetail } from "./updateDetail";
import { canQuickReply, UpdateReplyForm } from "./UpdateReplyForm";
import { UpdateHeader, UpdateHeadline } from "./UpdatesMessage";
import { type UpdateEntry, useUpdateReply, useUpdatesState } from "./useUpdates";

/** Which way a card goes: left when seen, right when told to go on, up with a typed reply. */
type Side = "left" | "right" | "up";

const AWAY: Record<Side, string> = {
  left: "translateX(-115%) rotate(-12deg)",
  right: "translateX(115%) rotate(12deg)",
  up: "translateY(-105%)",
};
/** Where the next card waits, behind the one on top. */
const PEEK = "translateY(0.875rem) scale(0.95)";

const stillMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Flies the card off while the next one scales up, then runs `then` with both out of the way. */
function flyOff(card: HTMLElement, side: Side, then: () => void) {
  if (card.dataset.leaving) return;
  if (stillMotion()) {
    card.style.transform = "";
    then();
    return;
  }
  card.dataset.leaving = "true";
  const next = card.parentElement?.querySelector<HTMLElement>("[data-card-peek]");
  const timing = { duration: 220, fill: "forwards" } as const;
  const rising = next?.animate({ transform: "none" }, { ...timing, easing: "ease-out" });
  const flight = card.animate(
    { transform: AWAY[side], opacity: 0 },
    { ...timing, easing: "ease-in" },
  );
  const settle = () => {
    flight.cancel();
    rising?.cancel();
    delete card.dataset.leaving;
    card.style.transform = "";
  };
  void flight.finished.then(() => {
    flushSync(then);
    settle();
  }, settle);
}

/** Brings an undone card back from where it went. */
function flyBack(card: HTMLElement, from: Side) {
  if (stillMotion()) return;
  card.animate(
    [
      { transform: AWAY[from], opacity: 0 },
      { transform: "none", opacity: 1 },
    ],
    {
      duration: 220,
      easing: "ease-out",
    },
  );
}

/** Lets go of a dragged card that isn't going anywhere. */
function settleBack(card: HTMLElement) {
  const held = card.style.transform;
  card.style.transform = "";
  if (held && !stillMotion()) {
    card.animate([{ transform: held }, { transform: "none" }], {
      duration: 160,
      easing: "ease-out",
    });
  }
}

/** Whether nothing between the finger and the card can still scroll sideways. */
function freeSideways(target: Element, card: Element) {
  for (let node: Element | null = target; node && node !== card; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const { overflowX } = getComputedStyle(node);
      if (overflowX === "auto" || overflowX === "scroll") return false;
    }
  }
  return true;
}

function continueLabel(plan: ContinuePlan) {
  if (plan.kind === "approve") return "Approve";
  if (plan.kind === "blocked") return "Continue";
  return `Send “${plan.text.length > 14 ? `${plan.text.slice(0, 13)}…` : plan.text}”`;
}

function Hint({
  action,
  keys,
  onClick,
  disabled,
  children,
}: {
  action: CardAction;
  keys: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      data-hint={action}
      className="flex min-w-0 flex-col items-center gap-0.5 rounded-xl border border-transparent p-1 group-data-[aim=continue]/cards:data-[hint=continue]:border-ring group-data-[aim=continue]/cards:data-[hint=continue]:bg-accent group-data-[aim=reply]/cards:data-[hint=reply]:border-ring group-data-[aim=reply]/cards:data-[hint=reply]:bg-accent group-data-[aim=seen]/cards:data-[hint=seen]:border-ring group-data-[aim=seen]/cards:data-[hint=seen]:bg-accent"
    >
      <Button variant="ghost" size="sm" disabled={disabled} onClick={onClick}>
        {children}
      </Button>
      <span aria-hidden="true" className="text-3xs text-muted-foreground pointer-coarse:hidden">
        {keys}
      </span>
    </span>
  );
}

/** A card arriving must not pull the cursor out of a field or another dialog. */
function mayTakeFocus(node: Element) {
  const active = document.activeElement;
  if (!active || node.closest("[role=dialog]")?.contains(active)) return true;
  // Someone moving along the view tabs by keyboard stays there: an arrow must not send anything.
  if (active.matches("[role=group] :focus-visible")) return false;
  return !active.closest("input, textarea, [contenteditable=true], [role=dialog]");
}

type Detail = ReturnType<typeof updateDetail> | undefined;

/** Where the update is from, and one plain line saying what it is. */
function CardTop({
  entry,
  detail,
  action,
}: {
  entry: UpdateEntry;
  detail: Detail;
  action?: ReactNode;
}) {
  return (
    <div className="shrink-0 touch-none select-none space-y-2 border-b px-5 pb-3 pt-4 pointer-fine:cursor-grab sm:px-7 sm:pt-5">
      <UpdateHeader entry={entry} titled />
      <h2 className="line-clamp-3 text-balance break-words text-xl font-semibold leading-snug sm:text-2xl">
        {!detail
          ? "Loading message…"
          : detail.pending.approvals.length > 0
            ? "Waiting for your approval"
            : detail.pending.userInputs.length > 0
              ? "Has a question for you"
              : (detail.request ?? <UpdateHeadline entry={entry} message={detail.message} />)}
      </h2>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm text-muted-foreground">{entry.thread.title}</p>
        {action}
      </div>
    </div>
  );
}

/** The next card, waiting where the top one will leave it. */
function PeekCard({ entry }: { entry: UpdateEntry }) {
  const projection = useThreadProjection(entry.ref)?.projection;
  return (
    <div
      inert
      aria-hidden="true"
      data-card-peek
      className="absolute inset-0 origin-bottom overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm"
      style={{ transform: PEEK }}
    >
      <CardTop entry={entry} detail={projection && updateDetail(entry.status, projection)} />
    </div>
  );
}

const STAMP =
  "pointer-events-none absolute z-10 max-w-3/4 truncate rounded-lg border-2 bg-card px-3 py-1 text-xl font-bold uppercase tracking-wide opacity-0 shadow-md";

function SwipeCard({
  entry,
  behind,
  fullScreen,
  replying,
  onReplyingChange,
  onSeen,
  onSend,
  takeReturn,
}: {
  entry: UpdateEntry;
  behind: ReactNode;
  fullScreen: boolean;
  replying: boolean;
  onReplyingChange: (replying: boolean) => void;
  onSeen: () => void;
  onSend: (send: Delivery) => void;
  /** The side an undone card comes back from, answered once. */
  takeReturn: (key: string) => Side | undefined;
}) {
  const { ref, thread, status } = entry;
  const projection = useThreadProjection(ref)?.projection;
  const detail = projection && updateDetail(status, projection);
  // A cached copy may show an older question or approval than the thread is on.
  const live = useThreadStatus(ref) === "live";
  const approval = detail?.pending.approvals[0];
  const project = useProject({ environmentId: ref.environmentId, projectId: thread.projectId });
  const canReply = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const commands = useUpdateReply();
  const editRow = useUpdatesState((state) => state.editRow);
  const navigate = useNavigate();
  const [notice, setNotice] = useState<string>();
  const root = useRef<HTMLDivElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const reading = useRef<HTMLDivElement | null>(null);
  const touch = useRef<{ x: number; y: number; sideways: boolean; upward: boolean } | null>(null);
  const mouse = useRef<{ id: number; x: number; y: number } | null>(null);

  const plan: ContinuePlan = canReply
    ? planContinue({
        status,
        thread,
        pending: live ? detail?.pending : undefined,
        message: projection && currentReply(projection.visibleTurnItems, thread.latestRun?.runId),
      })
    : { kind: "blocked", reason: "This connection can’t reply." };
  const replyable = canReply && detail !== undefined && canQuickReply(status, detail.pending);

  const mountCard = useStableCallback((node: HTMLDivElement | null) => {
    card.current = node;
    const from = node && takeReturn(entry.key);
    if (node && from) flyBack(node, from);
  });
  const mountReading = useStableCallback((node: HTMLDivElement | null) => {
    reading.current = node;
    if (node && mayTakeFocus(node)) node.focus({ preventScroll: true });
  });

  const leave = (side: Side, then: () => void) => {
    if (card.current) flyOff(card.current, side, then);
  };
  const closeReply = () => onReplyingChange(false);
  // However the reply box closes, the keys go back to the message.
  const mountReply = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    return () => reading.current?.focus({ preventScroll: true });
  });

  const proceed = () => {
    if (plan.kind === "blocked") {
      setNotice(plan.reason);
      aim(null);
      if (replyable && detail?.pending.userInputs.length) onReplyingChange(true);
      return;
    }
    const send =
      plan.kind === "approve"
        ? () => commands.approve(entry, plan.requestId)
        : plan.kind === "answer"
          ? () => commands.answer(entry, plan.requestId, plan.answers)
          : () => commands.startTurn(entry, plan.text);
    const title =
      plan.kind === "approve"
        ? `Approving “${thread.title}”…`
        : `Sending “${plan.text}” to “${thread.title}”…`;
    leave("right", () => onSend({ send, title, side: "right" }));
  };
  const run = (action: CardAction) => {
    const row = useUpdatesState.getState().rows[entry.key];
    const written =
      row?.draft?.trim() || Object.values(row?.picked?.values ?? {}).some((value) => value.length);
    // Seen or a canned reply must not step over an answer being written.
    if (action !== "reply" && replying && written) {
      aim(null);
      setNotice("Send or cancel your reply first.");
    } else if (action === "seen") leave("left", onSeen);
    else if (action === "continue") proceed();
    else if (replyable) onReplyingChange(true);
    else {
      setNotice(
        detail ? "This one can’t be answered here. Open the thread." : "Still loading this thread.",
      );
    }
  };

  // Written straight to the node: a render per move would drop frames.
  const aim = (action: CardAction | null, dx = 0, dy = 0) => {
    if (root.current) root.current.dataset.aim = action ?? "";
    const node = card.current;
    if (!node || node.dataset.leaving) return;
    if (!dx && !dy) {
      settleBack(node);
      return;
    }
    const tilt = stillMotion() ? 0 : Math.max(-9, Math.min(9, dx / 28));
    node.style.transform = `translate(${dx}px, ${dy}px) rotate(${tilt}deg)`;
  };
  /** Acts on a finished drag; the card leaves from where it was let go. */
  const drop = (action: CardAction | null) => {
    if (!action) {
      aim(null);
      return;
    }
    if (root.current) root.current.dataset.aim = "";
    if (action === "reply") aim(null);
    run(action);
  };
  const onKey = useStableCallback((event: KeyboardEvent) => {
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    // Keys belong to the stack only: not to the tabs above it, nor to a dialog opened on top.
    const scope = root.current?.closest("[role=dialog]") ?? root.current;
    if (target !== document.body && !scope?.contains(target)) return;
    // In full screen the dialog handles Esc.
    if (event.key === "Escape" && replying && !fullScreen) {
      event.preventDefault();
      closeReply();
      return;
    }
    const action = keyAction({
      key: event.key,
      modified: event.metaKey || event.ctrlKey || event.altKey || event.shiftKey,
      repeat: event.repeat,
      target: target.closest("input, textarea, select, [contenteditable=true]")
        ? "field"
        : target.closest("button, a, summary")
          ? "button"
          : "page",
    });
    if (!action) return;
    event.preventDefault();
    run(action);
  });
  // On the window so keys survive focus falling to the page; capture, as the dialog stops arrows.
  const mountCardRoot = useStableCallback((node: HTMLDivElement | null) => {
    root.current = node;
    if (!node) return;
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  const cancelTouch = () => {
    touch.current = null;
    aim(null);
  };
  const drag = (event: TouchEvent) => {
    const start = touch.current;
    const point = event.changedTouches[0];
    if (!start || !point) return null;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    return { start, dx, dy, action: swipeAction({ ...start, dx, dy }) };
  };

  return (
    <div
      ref={mountCardRoot}
      data-update-cards
      className="group/cards flex min-h-0 flex-1 flex-col"
      // A tap that blurred the reply box would bring the phone's tab bar back and move the button.
      onMouseDown={(event) => {
        if (replying && (event.target as Element).closest("button")) event.preventDefault();
      }}
      onTouchStart={(event) => {
        const point = event.touches[0];
        const target = event.target;
        if (
          event.touches.length !== 1 ||
          !point ||
          !(target instanceof Element) ||
          // Touches in a portal, such as an enlarged image, bubble here through React.
          !event.currentTarget.contains(target) ||
          target.closest("input, textarea, select, [contenteditable=true]")
        ) {
          cancelTouch();
          return;
        }
        const scroller = reading.current;
        touch.current = {
          x: point.clientX,
          y: point.clientY,
          sideways: freeSideways(target, event.currentTarget),
          // Read at the start: a drag that scrolls to the end must not also open the reply.
          upward:
            !scroller?.contains(target) ||
            scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2,
        };
      }}
      onTouchMove={(event) => {
        if (event.touches.length !== 1) {
          cancelTouch();
          return;
        }
        const moved = drag(event);
        if (!moved) return;
        const { start, dx, dy } = moved;
        const across = start.sideways && Math.abs(dx) > Math.abs(dy);
        const up = start.upward && dy < 0 && Math.abs(dy) > Math.abs(dx);
        aim(moved.action, across ? dx : 0, up ? Math.max(dy, -160) : 0);
      }}
      onTouchCancel={cancelTouch}
      onTouchEnd={(event) => {
        const moved = drag(event);
        if (!moved) return;
        touch.current = null;
        // Dragging a selection handle is not a swipe.
        drop(window.getSelection()?.toString() ? null : moved.action);
      }}
    >
      <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 px-3 pb-6 pt-1 sm:px-5">
        <div className="relative h-full">
          {behind}
          <section
            ref={mountCard}
            aria-label="Thread update"
            className="relative flex h-full origin-bottom flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-lg"
            onPointerDown={(event) => {
              // Touch has its own handlers above, which leave scrolling to the browser.
              if (event.pointerType !== "mouse" || event.button !== 0) return;
              const target = event.target as Element;
              if (
                !event.currentTarget.contains(target) ||
                // Dragging over the message selects its text instead.
                target.closest(
                  "button, a, input, textarea, select, summary, label, [data-card-text]",
                ) ||
                // The scrollbar.
                (target === reading.current && event.nativeEvent.offsetX >= target.clientWidth)
              )
                return;
              mouse.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const start = mouse.current;
              if (start?.id !== event.pointerId) return;
              const dx = event.clientX - start.x;
              const dy = event.clientY - start.y;
              const action = swipeAction({ dx, dy, sideways: true, upward: true });
              aim(action, dx, Math.max(-160, Math.min(0, dy)));
            }}
            onPointerUp={(event) => {
              const start = mouse.current;
              if (start?.id !== event.pointerId) return;
              mouse.current = null;
              const dx = event.clientX - start.x;
              const dy = event.clientY - start.y;
              drop(swipeAction({ dx, dy, sideways: true, upward: true }));
            }}
            onLostPointerCapture={() => {
              if (!mouse.current) return;
              mouse.current = null;
              aim(null);
            }}
          >
            <span
              aria-hidden="true"
              className={`${STAMP} right-6 top-1/3 rotate-6 border-muted-foreground group-data-[aim=seen]/cards:opacity-100`}
            >
              Seen
            </span>
            <span
              aria-hidden="true"
              className={`${STAMP} left-6 top-1/3 -rotate-6 border-success group-data-[aim=continue]/cards:opacity-100`}
            >
              {continueLabel(plan)}
            </span>
            <span
              aria-hidden="true"
              className={`${STAMP} bottom-6 left-1/2 -translate-x-1/2 border-info group-data-[aim=reply]/cards:opacity-100`}
            >
              Reply
            </span>
            <CardTop
              entry={entry}
              detail={detail}
              action={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void navigate({ to: "/$environmentId/$threadId", params: ref })}
                >
                  Open thread
                </Button>
              }
            />
            <div
              ref={mountReading}
              data-card-reading
              tabIndex={0}
              aria-label="Update message"
              className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain outline-none scrollbar-gutter-both"
            >
              <div data-card-text className="space-y-4 px-5 py-4 text-base sm:px-7">
                {detail?.request && (
                  <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/6 p-4">
                    {approval ? (
                      // Everything the approval says, as written: this is what Right agrees to.
                      <div className="space-y-2 whitespace-pre-wrap break-words">
                        {approval.appName && <p className="text-sm">{approval.appName}</p>}
                        <p className="text-lg font-semibold leading-snug">
                          {approval.detail ??
                            approval.reason ??
                            "Open the thread to see this approval."}
                        </p>
                        {approval.detail && approval.reason && (
                          <p className="text-sm">{approval.reason}</p>
                        )}
                      </div>
                    ) : (
                      <p className="break-words text-lg font-semibold leading-snug">
                        {detail.request}
                      </p>
                    )}
                    {detail.pending.userInputs[0]?.questions.map(
                      (question) =>
                        question.options.length > 0 && (
                          <p key={question.id} className="text-sm text-muted-foreground">
                            {question.options.map((option) => option.label).join(" · ")}
                          </p>
                        ),
                    )}
                    {plan.kind === "approve" && plan.warning && (
                      <p className="text-sm text-destructive">{plan.warning}</p>
                    )}
                  </div>
                )}
                {!detail ? (
                  <p className="text-muted-foreground">Loading message…</p>
                ) : detail.message?.text.trim() ? (
                  <ChatMarkdown
                    text={detail.message.text}
                    cwd={thread.worktreePath ?? project?.workspaceRoot}
                    threadRef={ref}
                    environmentId={ref.environmentId}
                  />
                ) : (
                  !detail.request && <p className="text-muted-foreground">No message yet.</p>
                )}
              </div>
            </div>
            <p
              aria-live="polite"
              className="shrink-0 px-5 text-center text-sm text-muted-foreground not-empty:py-2"
            >
              {notice}
            </p>
            <div className="max-h-3/5 shrink-0 overflow-y-auto px-5 has-[form]:pb-3 sm:px-7">
              {replying && detail && (
                <div ref={mountReply} className="space-y-2 border-t pt-3">
                  <UpdateReplyForm
                    entry={entry}
                    pending={detail.pending}
                    autoFocus
                    hold={(send) =>
                      leave("up", () =>
                        onSend({
                          send,
                          side: "up",
                          title: `Sending your reply to “${thread.title}”…`,
                          sent: () => editRow(entry.key, { draft: "", picked: undefined }),
                        }),
                      )
                    }
                    onSent={closeReply}
                  />
                  <Button variant="ghost" size="xs" onClick={closeReply}>
                    Cancel reply
                  </Button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
      <footer className="relative z-10 flex touch-none select-none items-start justify-between gap-1 border-t px-1 py-2 sm:px-3">
        <div>
          <Hint action="seen" keys="Left arrow" onClick={() => run("seen")}>
            <ArrowLeftIcon /> Seen
          </Hint>
        </div>
        <Hint action="reply" keys="Space" disabled={!replyable} onClick={() => run("reply")}>
          <ArrowUpIcon /> Reply
        </Hint>
        <div className="min-w-0">
          <Hint action="continue" keys="Right arrow" onClick={() => run("continue")}>
            {continueLabel(plan)} <ArrowRightIcon />
          </Hint>
        </div>
      </footer>
    </div>
  );
}

interface Delivery {
  send: () => ReturnType<ReturnType<typeof useUpdateReply>["startTurn"]>;
  title: string;
  side: Side;
  sent?: () => void;
}

/** Hides the update at once, but sends nothing until Undo lapses. */
function deliverLater(entry: UpdateEntry, { send, title, sent }: Delivery, undo: () => void) {
  const { hold, release, dismiss } = useUpdatesState.getState();
  const fail = (title: string) => {
    release(entry.key);
    toastManager.add({ type: "error", title });
  };
  hold(entry.key);
  undoToast({
    title,
    undo: () => {
      release(entry.key);
      undo();
    },
    commit: () => {
      if (threadMoved(entry.thread, readThreadShell(entry.ref))) {
        fail(`Nothing sent: “${entry.thread.title}” changed. It’s back in Updates.`);
        return;
      }
      void send().then((result) => {
        if (result._tag === "Failure") {
          fail(`Couldn’t send to “${entry.thread.title}”. It’s back in Updates.`);
          return;
        }
        sent?.();
        dismiss(entry);
        release(entry.key);
      });
    },
  });
}

function EmptyDeck({
  moved,
  fullScreen,
  onNext,
  onClose,
}: {
  /** The card on screen left by itself, rather than the stack running out. */
  moved: boolean;
  fullScreen: boolean;
  onNext: () => void;
  onClose: () => void;
}) {
  const focusOnMount = useStableCallback((node: HTMLElement | null) => {
    if (node && mayTakeFocus(node)) node.focus({ preventScroll: true });
  });
  const title = moved ? "That update moved on" : "You’re caught up";
  return (
    <div
      data-update-cards
      className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <InboxIcon className="size-6 text-muted-foreground" />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">
        {moved
          ? "It started running again or was handled somewhere else."
          : "New replies from your agents show up here."}
      </p>
      {(moved || fullScreen) && (
        <Button ref={focusOnMount} onClick={moved ? onNext : onClose}>
          {moved ? "Next update" : "Back to Updates"}
        </Button>
      )}
    </div>
  );
}

/** One update at a time as a card stack, in the page or filling the window. */
export function UpdatesCards({
  entries,
  inline,
  fullScreen,
  onFullScreenChange,
}: {
  entries: readonly UpdateEntry[];
  /** Whether the page itself is showing the stack. */
  inline: boolean;
  fullScreen: boolean;
  onFullScreenChange: (fullScreen: boolean) => void;
}) {
  const [replyKey, setReplyKey] = useState<string>();
  const [shownKey, setShownKey] = useState<string>();
  const returning = useRef<{ key: string; from: Side } | undefined>(undefined);
  const takeReturn = useStableCallback((key: string) => {
    const back = returning.current;
    if (back?.key !== key) return undefined;
    returning.current = undefined;
    return back.from;
  });
  const visible = inline || fullScreen;
  const deck = cardDeck(entries);
  // The card on screen stays put when something more urgent arrives, so a swipe can't land on it.
  const found = deck.find((candidate) => candidate.key === shownKey);
  // Nor is a card that leaves by itself swapped for another under a finger already moving.
  const moved = shownKey !== undefined && !found;
  const entry = found ?? deck[0];
  // Once the stack is put away it starts again from the most urgent card.
  const keep = !visible ? undefined : moved ? shownKey : entry?.key;
  if (keep !== shownKey) setShownKey(keep);
  if (!visible && replyKey !== undefined) setReplyKey(undefined);

  const advance = () => {
    setReplyKey(undefined);
    setShownKey(undefined);
  };
  const comeBack = (key: string, from: Side) => () => {
    returning.current = { key, from };
    setShownKey(key);
  };
  const close = () => {
    setReplyKey(undefined);
    onFullScreenChange(false);
  };

  const next = deck.find((candidate) => candidate.key !== entry?.key);
  const stack =
    moved || !entry ? (
      <EmptyDeck moved={moved} fullScreen={fullScreen} onNext={advance} onClose={close} />
    ) : (
      <SwipeCard
        key={entry.key}
        entry={entry}
        behind={next && <PeekCard key={next.key} entry={next} />}
        fullScreen={fullScreen}
        takeReturn={takeReturn}
        replying={replyKey === entry.key}
        onReplyingChange={(replying) => setReplyKey(replying ? entry.key : undefined)}
        onSeen={() => {
          const { seen, dismiss, putBack } = useUpdatesState.getState();
          const before = { key: entry.key, at: seen[entry.key] };
          dismiss(entry);
          advance();
          const back = comeBack(entry.key, "left");
          undoToast({
            title: `Marked “${entry.thread.title}” seen`,
            undo: () => {
              putBack(before);
              back();
            },
          });
        }}
        onSend={(delivery) => {
          advance();
          deliverLater(entry, delivery, comeBack(entry.key, delivery.side));
        }}
      />
    );

  return (
    <>
      {inline && !fullScreen && stack}
      <Dialog
        open={fullScreen}
        onOpenChange={(open, details) => {
          if (open) return;
          // Esc backs out of the reply box first.
          if (details.reason === "escape-key" && !moved && entry && replyKey === entry.key) {
            details.cancel();
            setReplyKey(undefined);
            return;
          }
          close();
        }}
        disablePointerDismissal
      >
        <DialogPopup
          variant="fullscreen"
          showCloseButton={false}
          bottomStickOnMobile={false}
          // Back on the page, the keys go to the card there rather than the button that opened this.
          finalFocus={() => document.querySelector<HTMLElement>("main [data-card-reading]") ?? true}
        >
          <header className="flex items-center px-3 py-2 sm:px-5">
            <Button variant="ghost" size="sm" onClick={close}>
              <XIcon /> Exit full screen
            </Button>
            <span className="sr-only">
              <DialogTitle>Updates cards</DialogTitle>
            </span>
          </header>
          {fullScreen && stack}
        </DialogPopup>
      </Dialog>
    </>
  );
}
