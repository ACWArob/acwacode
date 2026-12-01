import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";

/** Past this many context tokens, every message re-reads a costly history. */
const LONG_CHAT_TOKENS = 300_000;
/** A dismissed notice returns once the chat grows this much more. */
const LONG_CHAT_REARM_TOKENS = 200_000;

export const LONG_CHAT_SUMMARY_PROMPT =
  "Summarize this chat for a fresh start: goals, decisions, current state, open items, key file paths. Keep it under 400 words.";

export const formatTokenCount = (tokens: number) => `${Math.round(tokens / 1000)}k`;

export interface LongChatDismissal {
  readonly tokens: number;
  readonly summaryMessageId: string | null;
}

type NoticeMessage = Pick<OrchestrationV2ConversationMessage, "role" | "text" | "streaming"> & {
  readonly id: string;
};

export type LongChatNotice =
  | { readonly kind: "long"; readonly tokens: number }
  | { readonly kind: "summary"; readonly messageId: string; readonly text: string };

/**
 * The long-chat nudge, or, once the summary prompt was answered, the offer to carry that
 * summary into a new chat. Nothing while the summary is still being written.
 */
export function resolveLongChatNotice(input: {
  readonly usedTokens: number | null;
  readonly dismissal: LongChatDismissal | null;
  readonly messages: ReadonlyArray<NoticeMessage>;
}): LongChatNotice | null {
  const askedAt = input.messages.findLastIndex((message) => message.role === "user");
  if (askedAt !== -1 && input.messages[askedAt]!.text.includes(LONG_CHAT_SUMMARY_PROMPT)) {
    const reply = input.messages
      .slice(askedAt + 1)
      .findLast((message) => message.role === "assistant" && message.text.trim().length > 0);
    if (!reply || reply.streaming) return null;
    if (input.dismissal?.summaryMessageId !== reply.id)
      return { kind: "summary", messageId: reply.id, text: reply.text.trim() };
  }
  const tokens = input.usedTokens;
  if (tokens === null || tokens < LONG_CHAT_TOKENS) return null;
  if (input.dismissal !== null && tokens < input.dismissal.tokens + LONG_CHAT_REARM_TOKENS)
    return null;
  return { kind: "long", tokens };
}
