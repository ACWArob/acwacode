const denverClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Denver",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function isQuiet(now: number, start: string, end: string) {
  const time = denverClock.format(now);
  return start > end ? time >= start || time < end : time >= start && time < end;
}

export function canPing(sent: readonly number[], now: number, limit: number) {
  return sent.filter((time) => time > now - 3_600_000).length < limit;
}

export interface TelegramMessage {
  readonly chat: { readonly id: number; readonly type: string };
  readonly from?: { readonly id: number };
  readonly text?: string;
  readonly message_id?: number;
  readonly voice?: {
    readonly file_id: string;
    readonly duration: number;
    readonly file_size?: number;
  };
  readonly reply_to_message?: { readonly message_id: number };
}

export function isPairedPrivateChat(chatId: number, message: TelegramMessage) {
  return (
    message.chat.type === "private" && message.chat.id === chatId && message.from?.id === chatId
  );
}

export type InboundTarget<T> =
  | { readonly type: "help" }
  | { readonly type: "new" }
  | { readonly type: "reply"; readonly thread: T }
  | { readonly type: "unknown-reply" };

/** Where a paired-chat text or voice message goes: a command, a new thread, or a known thread. */
export function inboundTarget<T>(
  chatId: number,
  messages: ReadonlyMap<number, T>,
  message: TelegramMessage,
): InboundTarget<T> | undefined {
  if (!isPairedPrivateChat(chatId, message)) return undefined;
  const text = message.text?.trim();
  if (!message.voice) {
    if (!text) return undefined;
    if (text.startsWith("/")) return { type: "help" };
  }
  const replyId = message.reply_to_message?.message_id;
  if (replyId === undefined) return { type: "new" };
  const thread = messages.get(replyId);
  return thread === undefined ? { type: "unknown-reply" } : { type: "reply", thread };
}

export interface OwnedThread {
  readonly since: number;
  readonly answeredRunId: string | null;
}

/** The run whose answer is still owed to a Telegram-started thread, or null. */
export function answerDue(
  owned: OwnedThread | undefined,
  thread: {
    readonly status: string;
    readonly activityRunStatus?: string | null | undefined;
    readonly latestRunId: string | null;
    readonly latestRunCompletedAt: number | null;
  },
) {
  if (owned === undefined || thread.latestRunId === null) return null;
  if ((thread.activityRunStatus ?? thread.status) !== "completed") return null;
  if (thread.latestRunCompletedAt === null || thread.latestRunCompletedAt < owned.since)
    return null;
  return thread.latestRunId === owned.answeredRunId ? null : thread.latestRunId;
}

const ANSWER_LIMIT = 3500;

/** The run's last assistant message, trimmed to fit one Telegram message. */
export function finalAnswer(
  messages: ReadonlyArray<{
    readonly role: string;
    readonly runId: string | null;
    readonly text: string;
  }>,
  runId: string,
) {
  const text = messages
    .findLast((message) => message.role === "assistant" && message.runId === runId)
    ?.text.trim();
  if (!text) return null;
  const characters = Array.from(text);
  return characters.length <= ANSWER_LIMIT
    ? text
    : `${characters.slice(0, ANSWER_LIMIT).join("").trimEnd()}…\n\n(Open kotrai for the rest.)`;
}
