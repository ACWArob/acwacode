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

export function replyTarget<T>(
  chatId: number,
  messages: ReadonlyMap<number, T>,
  message: TelegramMessage,
) {
  if (!isPairedPrivateChat(chatId, message) || !message.text?.trim()) return undefined;
  const replyId = message.reply_to_message?.message_id;
  return replyId === undefined ? undefined : messages.get(replyId);
}

export function voiceTarget<T>(
  chatId: number,
  messages: ReadonlyMap<number, T>,
  message: TelegramMessage,
) {
  if (!isPairedPrivateChat(chatId, message) || !message.voice) return undefined;
  const replyId = message.reply_to_message?.message_id;
  if (replyId === undefined) return { type: "new" } as const;
  const thread = messages.get(replyId);
  return thread === undefined
    ? ({ type: "unknown-reply" } as const)
    : ({ type: "reply", thread } as const);
}
