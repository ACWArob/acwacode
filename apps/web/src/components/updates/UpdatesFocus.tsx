import { useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, InboxIcon, XIcon } from "lucide-react";
import { type ReactNode, type TouchEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useDeviceLayout } from "../../hooks/useDeviceLayout";
import { useKeyboardViewportHeight } from "../../hooks/useKeyboardViewportHeight";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  readThreadShell,
  useProject,
  useThreadProjection,
  useThreadStatus,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useUiStateStore } from "../../uiStateStore";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  type ContinuePlan,
  currentReply,
  earlierReplies,
  type FocusAction,
  focusDeck,
  keyAction,
  planContinue,
  swipeAction,
  threadMoved,
} from "./focus.logic";
import { undoToast } from "./undoToast";
import { updateDetail } from "./updateDetail";
import { canQuickReply, UpdateReplyForm } from "./UpdateReplyForm";
import { UpdateHeader, UpdateTime } from "./UpdatesMessage";
import { type UpdateEntry, useUpdateReply, useUpdatesState } from "./useUpdates";

/** Which way a card moves: -1 off to the left (seen), 1 off to the right (sent). */
type Side = -1 | 1;

const stillMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Moves the card off its side, then runs `then` while it is still out of sight. */
function slideOff(card: HTMLElement, side: Side, then: () => void) {
  if (card.dataset.leaving) return;
  if (stillMotion()) {
    card.style.transform = "";
    then();
    return;
  }
  card.dataset.leaving = "true";
  const animation = card.animate(
    { transform: `translateX(${side * 45}%)`, opacity: 0 },
    { duration: 150, easing: "ease-in", fill: "forwards" },
  );
  const settle = () => {
    animation.cancel();
    delete card.dataset.leaving;
    card.style.transform = "";
  };
  void animation.finished.then(() => {
    flushSync(then);
    settle();
  }, settle);
}

function slideIn(card: HTMLElement, from: Side) {
  if (stillMotion()) return;
  card.animate(
    [
      { transform: `translateX(${from * 3}rem)`, opacity: 0 },
      { transform: "translateX(0)", opacity: 1 },
    ],
    { duration: 180, easing: "ease-out" },
  );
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
  action: FocusAction;
  keys: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      data-hint={action}
      className="flex min-w-0 flex-col items-center gap-0.5 rounded-xl border border-transparent p-1 group-data-[aim=continue]/focus:data-[hint=continue]:border-ring group-data-[aim=continue]/focus:data-[hint=continue]:bg-accent group-data-[aim=reply]/focus:data-[hint=reply]:border-ring group-data-[aim=reply]/focus:data-[hint=reply]:bg-accent group-data-[aim=seen]/focus:data-[hint=seen]:border-ring group-data-[aim=seen]/focus:data-[hint=seen]:bg-accent"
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

/** A thumb-sized action for touch screens; mouse and keyboard keep the small ones. */
function TouchAction({
  action,
  note,
  onClick,
  disabled,
  children,
}: {
  action: FocusAction;
  /** What the press will do, when the label alone doesn't say. */
  note?: string | undefined;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-hint={action}
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-0 touch-manipulation flex-col items-center justify-center rounded-2xl border bg-card px-1 font-semibold text-card-foreground shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 data-[hint=reply]:h-18 data-[hint=reply]:border-primary data-[hint=reply]:bg-primary data-[hint=reply]:text-lg data-[hint=reply]:text-primary-foreground data-[hint=continue]:h-16 data-[hint=seen]:h-16 motion-safe:transition-transform motion-safe:active:scale-95 group-data-[aim=continue]/focus:data-[hint=continue]:ring-2 group-data-[aim=continue]/focus:data-[hint=continue]:ring-inset group-data-[aim=continue]/focus:data-[hint=continue]:ring-ring group-data-[aim=reply]/focus:data-[hint=reply]:ring-2 group-data-[aim=reply]/focus:data-[hint=reply]:ring-inset group-data-[aim=reply]/focus:data-[hint=reply]:ring-primary-foreground group-data-[aim=seen]/focus:data-[hint=seen]:ring-2 group-data-[aim=seen]/focus:data-[hint=seen]:ring-inset group-data-[aim=seen]/focus:data-[hint=seen]:ring-ring"
    >
      <span className="flex items-center gap-1.5">{children}</span>
      {note && (
        <span className="line-clamp-2 break-words text-center text-xs font-normal leading-tight opacity-70">
          {note}
        </span>
      )}
    </button>
  );
}

function FocusCard({
  entry,
  replying,
  onReplyingChange,
  onSeen,
  onSend,
  onClose,
  enterFrom,
}: {
  entry: UpdateEntry;
  replying: boolean;
  onReplyingChange: (replying: boolean) => void;
  onSeen: () => void;
  onSend: (send: Delivery) => void;
  onClose: () => void;
  enterFrom: Side | undefined;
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
  const seenAt = useUpdatesState((state) => state.seen[entry.key]);
  const localVisit = useUiStateStore((state) => state.threadLastVisitedAtById[entry.key]);
  const visited = thread.lastVisitedAt === undefined ? localVisit : thread.lastVisitedAt;
  const earlier = detail
    ? earlierReplies(
        detail.replies,
        detail.message?.id,
        Math.max(seenAt ?? 0, Date.parse(visited ?? "") || 0),
      )
    : [];
  const [showEarlier, setShowEarlier] = useState(false);
  const navigate = useNavigate();
  const [notice, setNotice] = useState<string>();
  const root = useRef<HTMLDivElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const reading = useRef<HTMLDivElement | null>(null);
  const touch = useRef<{ x: number; y: number; sideways: boolean; upward: boolean } | null>(null);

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
    if (node && enterFrom) slideIn(node, enterFrom);
  });
  const mountReading = useStableCallback((node: HTMLDivElement | null) => {
    reading.current = node;
    node?.focus({ preventScroll: true });
  });

  const leave = (side: Side, then: () => void) => {
    if (card.current) slideOff(card.current, side, then);
  };
  const closeReply = () => onReplyingChange(false);
  // Focused within the tap itself: iOS raises the keyboard at no other time.
  const openReply = () => {
    flushSync(() => onReplyingChange(true));
    root.current?.querySelector<HTMLElement>("form textarea, form input")?.focus({
      preventScroll: true,
    });
  };
  // However the reply box closes, the keys go back to the message.
  const mountReply = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    return () => reading.current?.focus({ preventScroll: true });
  });

  const proceed = () => {
    if (plan.kind === "blocked") {
      setNotice(plan.reason);
      aim(null, 0);
      if (replyable && detail?.pending.userInputs.length) openReply();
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
    leave(1, () => onSend({ send, title }));
  };
  const run = (action: FocusAction) => {
    const row = useUpdatesState.getState().rows[entry.key];
    const written =
      row?.draft?.trim() || Object.values(row?.picked?.values ?? {}).some((value) => value.length);
    // Seen or a canned reply must not step over an answer being written.
    if (action !== "reply" && replying && written) {
      aim(null, 0);
      setNotice("Send or cancel your reply first.");
    } else if (action === "seen") leave(-1, onSeen);
    else if (action === "continue") proceed();
    else if (replyable) openReply();
    else {
      setNotice(
        detail ? "This one can’t be answered here. Open the thread." : "Still loading this thread.",
      );
    }
  };

  // Written straight to the node: a render per touch move would drop frames.
  const aim = (action: FocusAction | null, dx: number) => {
    if (root.current) root.current.dataset.aim = action ?? "";
    if (card.current) card.current.style.transform = dx ? `translateX(${dx}px)` : "";
  };
  const onKey = useStableCallback((event: KeyboardEvent) => {
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    // A dialog opened on top, such as an image preview, keeps its own keys.
    if (target !== document.body && !root.current?.closest("[role=dialog]")?.contains(target))
      return;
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
    aim(null, 0);
  };
  const drag = (event: TouchEvent) => {
    const start = touch.current;
    const point = event.changedTouches[0];
    if (!start || !point) return null;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    return { dx, dy, action: swipeAction({ ...start, dx, dy }) };
  };

  return (
    <div
      ref={mountCardRoot}
      data-focus-mode
      className="group/focus flex min-h-0 flex-1 flex-col overflow-hidden"
      // A tap that blurred the reply box would drop the keyboard and move the button first.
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
        const across = touch.current?.sideways && Math.abs(moved.dx) > Math.abs(moved.dy);
        aim(moved.action, across ? moved.dx : 0);
      }}
      onTouchCancel={cancelTouch}
      onTouchEnd={(event) => {
        const moved = drag(event);
        touch.current = null;
        // Dragging a selection handle is not a swipe.
        if (!moved?.action || window.getSelection()?.toString()) {
          aim(null, 0);
          return;
        }
        if (root.current) root.current.dataset.aim = "";
        // The card leaves from where the finger let go.
        if (moved.action === "reply") aim(null, 0);
        run(moved.action);
      }}
    >
      <header className="flex items-center gap-2 px-3 pt-2 sm:px-5">
        <Button variant="ghost" size="sm" onClick={onClose}>
          <XIcon /> Exit
        </Button>
        <span className="ml-auto" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void navigate({ to: "/$environmentId/$threadId", params: ref })}
        >
          Open thread
        </Button>
      </header>
      <div ref={mountCard} className="flex min-h-0 flex-1 flex-col">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-5 pt-3">
          <UpdateHeader entry={entry} titled />
          <DialogTitle>{thread.title}</DialogTitle>
        </div>
        <div
          ref={mountReading}
          tabIndex={0}
          aria-label="Update message"
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain outline-none scrollbar-gutter-both"
        >
          <div className="mx-auto w-full max-w-3xl space-y-4 px-5 py-4 text-base">
            {earlier.length > 0 && (
              <Button
                variant="outline"
                size="xs"
                aria-expanded={showEarlier}
                onClick={() => setShowEarlier(!showEarlier)}
              >
                {showEarlier ? "Hide earlier" : `+${earlier.length} earlier`}
              </Button>
            )}
            {showEarlier &&
              earlier.map((reply) => (
                <div key={reply.id} className="space-y-2 border-b pb-4 text-muted-foreground">
                  <p className="text-xs">
                    <UpdateTime at={DateTime.formatIso(reply.updatedAt)} />
                  </p>
                  <ChatMarkdown
                    text={reply.text}
                    cwd={thread.worktreePath ?? project?.workspaceRoot}
                    threadRef={ref}
                    environmentId={ref.environmentId}
                  />
                </div>
              ))}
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
                  <p className="break-words text-lg font-semibold leading-snug">{detail.request}</p>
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
            {showEarlier && earlier.length > 0 && <p className="text-xs font-medium">Latest</p>}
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
        <div className="mx-auto w-full max-w-3xl px-5">
          <p aria-live="polite" className="text-center text-sm text-muted-foreground">
            {notice}
          </p>
          {replying && detail && (
            <div ref={mountReply} className="space-y-2 border-t pt-3">
              <UpdateReplyForm
                entry={entry}
                pending={detail.pending}
                autoFocus
                hold={(send) =>
                  leave(1, () =>
                    onSend({
                      send,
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
      </div>
      <footer className="touch-none select-none border-t">
        <div className="flex items-start justify-between gap-1 px-1 py-2 pointer-coarse:hidden sm:px-3">
          <div>
            <Hint action="seen" keys="Left arrow" onClick={() => run("seen")}>
              <ArrowLeftIcon /> Seen
            </Hint>
          </div>
          <Hint
            action="reply"
            keys="Up arrow or Space"
            disabled={!replyable}
            onClick={() => run("reply")}
          >
            <ArrowUpIcon /> Reply
          </Hint>
          <div className="min-w-0">
            <Hint action="continue" keys="Right arrow" onClick={() => run("continue")}>
              {continueLabel(plan)} <ArrowRightIcon />
            </Hint>
          </div>
        </div>
        <div className="hidden grid-cols-[1fr_1.4fr_1fr] items-center gap-2 p-2 pointer-coarse:grid sm:gap-3 sm:px-4">
          <TouchAction action="seen" onClick={() => run("seen")}>
            <ArrowLeftIcon aria-hidden="true" className="size-5" /> Seen
          </TouchAction>
          <TouchAction action="reply" disabled={!replyable} onClick={() => run("reply")}>
            Reply
          </TouchAction>
          <TouchAction
            action="continue"
            note={plan.kind === "blocked" ? undefined : continueLabel(plan)}
            onClick={() => run("continue")}
          >
            Continue <ArrowRightIcon aria-hidden="true" className="size-5" />
          </TouchAction>
        </div>
      </footer>
    </div>
  );
}

interface Delivery {
  send: () => ReturnType<ReturnType<typeof useUpdateReply>["startTurn"]>;
  title: string;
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

function FocusDeck({
  entries,
  replyKey,
  onReplyKeyChange,
  onClose,
}: {
  entries: readonly UpdateEntry[];
  replyKey: string | undefined;
  onReplyKeyChange: (key: string | undefined) => void;
  onClose: () => void;
}) {
  const deck = focusDeck(entries);
  const focusOnMount = useStableCallback((node: HTMLElement | null) => {
    node?.focus({ preventScroll: true });
  });
  const [shown, setShown] = useState<{ key: string | undefined; from: Side | undefined }>({
    key: undefined,
    from: undefined,
  });
  // The card on screen stays put when something more urgent arrives, so a swipe can't land on it.
  const found = deck.find((candidate) => candidate.key === shown.key);
  const entry = found ?? deck[0];
  // Nor is a card that leaves by itself swapped for another under a finger already moving.
  const gone = shown.key !== undefined && !found;
  if (!gone && entry && entry.key !== shown.key) setShown({ key: entry.key, from: shown.from });

  const advance = (from: Side) => {
    onReplyKeyChange(undefined);
    setShown({ key: undefined, from });
  };
  const comeBack = (key: string, from: Side) => () => {
    // A reply box left open on another card must not swallow the next Esc.
    onReplyKeyChange(undefined);
    setShown({ key, from });
  };

  if (gone || !entry) {
    return (
      <div
        key={gone ? "gone" : "done"}
        data-focus-mode
        className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
      >
        <InboxIcon className="size-6 text-muted-foreground" />
        <DialogTitle>{gone ? "That update moved on" : "You’re caught up"}</DialogTitle>
        {gone && (
          <p className="text-sm text-muted-foreground">
            It started running again or was handled somewhere else.
          </p>
        )}
        <Button ref={focusOnMount} onClick={gone ? () => advance(1) : onClose}>
          {gone ? "Next update" : "Back to Updates"}
        </Button>
      </div>
    );
  }
  return (
    <FocusCard
      key={entry.key}
      entry={entry}
      enterFrom={shown.from}
      replying={replyKey === entry.key}
      onReplyingChange={(replying) => onReplyKeyChange(replying ? entry.key : undefined)}
      onClose={onClose}
      onSeen={() => {
        const { seen, dismiss, putBack } = useUpdatesState.getState();
        const before = { key: entry.key, at: seen[entry.key] };
        dismiss(entry);
        advance(1);
        const back = comeBack(entry.key, -1);
        undoToast({
          title: `Marked “${entry.thread.title}” seen`,
          undo: () => {
            putBack(before);
            back();
          },
        });
      }}
      onSend={(delivery) => {
        advance(-1);
        deliverLater(entry, delivery, comeBack(entry.key, 1));
      }}
    />
  );
}

/** One update at a time, filling the window, handled by swipe or arrow keys. */
export function UpdatesFocus({
  entries,
  open,
  onClose,
}: {
  entries: readonly UpdateEntry[];
  open: boolean;
  onClose: () => void;
}) {
  const [replyKey, setReplyKey] = useState<string>();
  const keyboardHeight = useKeyboardViewportHeight(useDeviceLayout() !== "desktop");
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        // Esc backs out of the reply box first.
        if (details.reason === "escape-key" && replyKey) {
          details.cancel();
          setReplyKey(undefined);
          return;
        }
        setReplyKey(undefined);
        onClose();
      }}
      disablePointerDismissal
    >
      <DialogPopup
        variant="fullscreen"
        showCloseButton={false}
        bottomStickOnMobile={false}
        data-keyboard-fit=""
        // iOS lays the keyboard over the page, which would hide the reply box and the buttons.
        style={keyboardHeight === null ? undefined : { height: keyboardHeight, paddingBottom: 0 }}
      >
        <FocusDeck
          entries={entries}
          replyKey={replyKey}
          onReplyKeyChange={setReplyKey}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}
