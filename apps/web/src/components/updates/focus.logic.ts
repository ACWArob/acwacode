import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { RuntimeRequestId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { plainMessage, type UpdateStatus } from "./updates.logic";

export type FocusAction = "seen" | "continue" | "reply";

const SWIPE_MIN = 70;

/**
 * What a finished touch drag means. `sideways` and `upward` are false when whatever was under
 * the finger could still scroll that way, so reading never fires an action.
 */
export function swipeAction({
  dx,
  dy,
  sideways,
  upward,
}: {
  dx: number;
  dy: number;
  sideways: boolean;
  upward: boolean;
}): FocusAction | null {
  const across = Math.abs(dx);
  const along = Math.abs(dy);
  if (across >= SWIPE_MIN && across > along * 1.5) {
    return sideways ? (dx < 0 ? "seen" : "continue") : null;
  }
  return upward && dy <= -SWIPE_MIN && along > across * 1.5 ? "reply" : null;
}

export function keyAction({
  key,
  modified,
  repeat,
  target,
}: {
  key: string;
  modified: boolean;
  repeat: boolean;
  target: "field" | "button" | "page";
}): FocusAction | null {
  if (modified || repeat || target === "field") return null;
  if (key === "ArrowLeft") return "seen";
  if (key === "ArrowRight") return "continue";
  if (key === "ArrowUp") return "reply";
  // Space on a focused button presses it.
  return key === " " && target === "page" ? "reply" : null;
}

const YES_NO_OPENER =
  /^(?:(?:so|and|also|now|then)\s+)?(?:should|shall|can|could|may|do|does|did|is|are|was|were|will|would|has|have|am|want|ready|ok|okay|proceed|continue|go ahead|sound|sounds|look|looks|happy)\b/i;
const OPEN_OPENER =
  /^(?:what|which|how|why|who|whose|(?:when|where) (?:should|do|does|is|are|can))\b/i;
const SIGN_OFF = /^(?:let me know|just say|say the word|i['’]ll wait|your call|up to you)\b/i;

/** Whether a message ends by asking something that "yes" answers. */
export function isYesNoQuestion(text: string) {
  const last = text
    .replace(/```[\s\S]*?(```|$)/g, "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .findLast(Boolean);
  const sentences = plainMessage(last ?? "").split(/(?<=[.!?])\s+/);
  while (sentences.length > 1 && SIGN_OFF.test(sentences.at(-1)!)) sentences.pop();
  const asked = sentences.at(-1)!.trim();
  if (!asked.endsWith("?") || OPEN_OPENER.test(asked)) return false;
  // "A or B?" wants a pick, not a yes.
  if (/\sor\s(?!not\b)/i.test(asked)) return false;
  // The question is often the tail of a sentence: "If that looks right, should I merge?"
  return [asked, asked.split(/[,;:—–]\s*|\s-\s/).at(-1)!].some((part) => YES_NO_OPENER.test(part));
}

/**
 * The latest run's reply, while it still stands: a question from an earlier run, or one already
 * answered, must not get a "yes".
 */
export function currentReply(
  items: readonly { item: { type: string; runId: string | null; text?: string } }[],
  latestRunId: string | undefined,
) {
  const last = items.findLast(
    ({ item }) =>
      item.type === "user_message" || (item.type === "assistant_message" && item.text?.trim()),
  )?.item;
  return last?.type === "assistant_message" && last.runId === latestRunId ? last.text : undefined;
}

/**
 * The chat's other replies since it was last read, oldest first: each run's last one, so the
 * narration along the way stays out. `latestId` is the reply already on the card.
 */
export function earlierReplies<
  T extends { id: string; runId: string | null; updatedAt: DateTime.Utc },
>(replies: readonly T[], latestId: string | undefined, since: number) {
  if (latestId === undefined) return [];
  const lastOfRun = new Map(replies.map((reply) => [reply.runId ?? reply.id, reply]));
  return [...lastOfRun.values()].filter(
    (reply) => reply.id !== latestId && DateTime.toEpochMillis(reply.updatedAt) > since,
  );
}

export type ContinuePlan =
  | { kind: "turn"; text: "continue" | "yes" }
  | { kind: "answer"; requestId: RuntimeRequestId; answers: Record<string, string>; text: string }
  | { kind: "approve"; requestId: RuntimeRequestId; warning?: string }
  | { kind: "blocked"; reason: string };

const blocked = (reason: string): ContinuePlan => ({ kind: "blocked", reason });

function yesAnswer(request: PendingThreadRequests["userInputs"][number]): ContinuePlan {
  const [question, ...more] = request.questions;
  const answerable =
    request.responseCapability === "live" || request.responseCapability === "message";
  if (!answerable || !question) return blocked("Open the thread to answer this one.");
  if (more.length > 0 || question.multiSelect) return blocked("This one needs a typed reply.");
  const yeses = question.options.filter((option) => /^yes\b/i.test(option.label.trim()));
  const yes =
    yeses.find((option) => option.label.trim().toLowerCase() === "yes") ??
    (yeses.length === 1 ? yeses[0] : undefined);
  const value = yes
    ? (yes.value ?? yes.label)
    : question.options.length === 0 &&
        question.allowCustomAnswer !== false &&
        isYesNoQuestion(question.question)
      ? "yes"
      : undefined;
  return value === undefined
    ? blocked("Not a yes or no question. Reply instead.")
    : {
        kind: "answer",
        requestId: request.requestId,
        answers: { [question.id]: value },
        text: yes?.label ?? "yes",
      };
}

/** What swiping right does for one update. Anything it would have to guess at is refused. */
export function planContinue({
  status,
  thread,
  pending,
  message,
}: {
  status: UpdateStatus;
  thread: { hasPendingApprovals: boolean; hasPendingUserInput: boolean };
  /** Undefined until the thread's detail has loaded. */
  pending: PendingThreadRequests | undefined;
  message: string | undefined;
}): ContinuePlan {
  if (!pending) return blocked("Still loading this thread.");
  const approval = pending.approvals[0];
  if (approval) {
    if (approval.responseCapability !== "live") {
      return blocked("This approval can’t be answered any more. Open the thread.");
    }
    const once = approval.options?.find((option) => option.decision === "accept");
    if (approval.options && !once) return blocked("Open the thread to choose how to approve this.");
    if (!approval.detail && !approval.reason) {
      return blocked("This approval doesn’t say what it’s for. Open the thread.");
    }
    return {
      kind: "approve",
      requestId: approval.requestId,
      ...(once?.warning ? { warning: once.warning } : {}),
    };
  }
  if (thread.hasPendingApprovals) return blocked("Open the thread to approve this one.");
  const request = pending.userInputs[0];
  if (request) return yesAnswer(request);
  if (thread.hasPendingUserInput) return blocked("Still loading this thread’s question.");
  if (status === "Running") return blocked("This thread is still running.");
  // A run that broke or stopped is retried; its last message asked about something else.
  const asked = status === "Done" && message !== undefined && isYesNoQuestion(message);
  return { kind: "turn", text: asked ? "yes" : "continue" };
}

interface HeldThread {
  latestRun?: { runId: string } | null;
  hasPendingApprovals: boolean;
  hasPendingUserInput: boolean;
  archivedAt?: unknown;
  deletedAt?: unknown;
}

/** Whether a held send is stale: the thread went on, or asks something else, since the swipe. */
export const threadMoved = (before: HeldThread, now: HeldThread | null) =>
  !now ||
  Boolean(now.archivedAt || now.deletedAt) ||
  now.latestRun?.runId !== before.latestRun?.runId ||
  now.hasPendingApprovals !== before.hasPendingApprovals ||
  now.hasPendingUserInput !== before.hasPendingUserInput;

/** Running work has nothing to decide on yet, so focus mode skips it. */
export const focusDeck = <T extends { status: UpdateStatus }>(entries: readonly T[]) =>
  entries.filter((entry) => entry.status !== "Running");
