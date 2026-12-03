import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";

export const mentionHandle = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

/**
 * Which thread an inbox reply goes to: a leading @thread (full handle or unique prefix), else
 * the replied-to message. Anything unclear is refused, never guessed.
 */
export function routeInboxReply(
  input: string,
  replyKey: string | null,
  targets: readonly { readonly key: string; readonly title: string }[],
): { key: string; text: string } | { error: string } {
  const trimmed = input.trim();
  const mention = /^@(\S+)/.exec(trimmed);
  if (!mention) {
    if (targets.some((target) => target.key === replyKey)) {
      return { key: replyKey!, text: trimmed };
    }
    return {
      error: replyKey
        ? "That thread no longer needs you. Pick another message."
        : "Pick a message to reply to, or start with @thread.",
    };
  }
  const typed = mentionHandle(mention[1]!);
  const exact = targets.filter((target) => mentionHandle(target.title) === typed);
  const matches = exact.length
    ? exact
    : targets.filter((target) => typed && mentionHandle(target.title).startsWith(typed));
  if (matches.length !== 1) {
    return {
      error: matches.length
        ? `${mention[0]} matches more than one thread. Type more of it, or use Reply.`
        : `No thread here matches ${mention[0]}.`,
    };
  }
  const text = trimmed.slice(mention[0].length).trim();
  return text ? { key: matches[0]!.key, text } : { error: "Write a reply after the @thread." };
}

export interface InboxTarget {
  readonly key: string;
  readonly title: string;
  readonly shown: boolean;
  /** Ids of the thread's pending requests; undefined until its detail has loaded. */
  readonly ask: string | undefined;
}

/**
 * Routes a reply against the threads listed while it was written and those listed now, so a
 * thread that left or changed its question holds the reply instead of passing it on.
 */
export function resolveInboxReply(
  input: string,
  replyKey: string | null,
  before: readonly InboxTarget[],
  now: readonly InboxTarget[],
) {
  const gone = before.filter((old) => !now.some((target) => target.key === old.key));
  const route = routeInboxReply(input, replyKey, [...now, ...gone]);
  if ("error" in route) return route;
  const target = now.find((candidate) => candidate.key === route.key);
  if (!target?.shown) return { error: "That thread isn’t in the stream right now." };
  if (target.ask === undefined)
    return { error: "Still loading that thread. Try again in a moment." };
  if (before.find((old) => old.key === route.key)?.ask !== target.ask) {
    return { error: "That thread changed while you were typing. Check it, then send again." };
  }
  return route;
}

/** What a typed reply does in a thread: start a turn, answer its question, or neither. */
export function planInboxSend(
  text: string,
  thread: { readonly hasPendingApprovals: boolean; readonly hasPendingUserInput: boolean },
  pending: PendingThreadRequests,
) {
  const blocked = (reason: string) => ({ kind: "blocked" as const, reason });
  if (thread.hasPendingApprovals || pending.approvals.length > 0) {
    return blocked("This thread is waiting on an approval. Open it to approve or decline.");
  }
  const request = pending.userInputs[0];
  if (!request) {
    return thread.hasPendingUserInput
      ? blocked("Still loading this thread’s question. Try again in a moment.")
      : { kind: "turn" as const };
  }
  const [question, ...more] = request.questions;
  const answerable =
    request.responseCapability === "live" || request.responseCapability === "message";
  if (!answerable || !question || more.length > 0 || question.multiSelect) {
    return blocked("Open the thread to answer this one.");
  }
  const typed = text.toLowerCase();
  const option = question.options.find(
    (item) => item.label.toLowerCase() === typed || item.value?.toLowerCase() === typed,
  );
  if (!option && question.allowCustomAnswer === false) {
    return blocked(`Answer with one of: ${question.options.map((item) => item.label).join(", ")}.`);
  }
  return {
    kind: "answer" as const,
    requestId: request.requestId,
    answers: { [question.id]: option ? (option.value ?? option.label) : text },
  };
}
