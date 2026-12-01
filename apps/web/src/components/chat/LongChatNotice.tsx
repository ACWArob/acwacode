import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { XIcon } from "lucide-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import {
  formatTokenCount,
  LONG_CHAT_SUMMARY_PROMPT,
  type LongChatDismissal,
  resolveLongChatNotice,
} from "./longChatNotice.logic";

const LongChatDismissalSchema = Schema.NullOr(
  Schema.Struct({ tokens: Schema.Number, summaryMessageId: Schema.NullOr(Schema.String) }),
);

/** Puts the summary prompt in the composer, after any draft, for the user to send. */
export function insertLongChatSummaryPrompt(target: ComposerThreadTarget): void {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(target)?.prompt.trimEnd() ?? "";
  if (draft.includes(LONG_CHAT_SUMMARY_PROMPT)) return;
  store.setPrompt(
    target,
    draft ? `${draft}\n\n${LONG_CHAT_SUMMARY_PROMPT}` : LONG_CHAT_SUMMARY_PROMPT,
  );
}

/** Above the composer: a long chat costs more per message, so offer a summary and a fresh chat. */
export function LongChatNotice(props: {
  readonly threadKey: string;
  readonly usedTokens: number | null;
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly onSummarize: () => void;
  readonly onNewChat: (summary: string) => void;
}) {
  const [dismissal, setDismissal] = useLocalStorage<
    LongChatDismissal | null,
    typeof LongChatDismissalSchema.Encoded
  >(`kotrai:long-chat-dismissed:${props.threadKey}`, null, LongChatDismissalSchema);
  const notice = resolveLongChatNotice({
    usedTokens: props.usedTokens,
    dismissal,
    messages: props.messages,
  });
  if (notice === null) return null;
  const dismiss = () =>
    setDismissal({
      tokens: props.usedTokens ?? 0,
      summaryMessageId:
        notice.kind === "summary" ? notice.messageId : (dismissal?.summaryMessageId ?? null),
    });
  return (
    <div
      role="status"
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
    >
      <p className="min-w-0 flex-1 basis-56 text-muted-foreground">
        {notice.kind === "long"
          ? `This chat is long (≈${formatTokenCount(notice.tokens)} tokens), so every message costs more. Start a fresh chat with a summary?`
          : "Summary ready. Carry it into a fresh chat to keep each message cheap."}
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            if (notice.kind === "long") {
              props.onSummarize();
              return;
            }
            dismiss();
            props.onNewChat(notice.text);
          }}
        >
          {notice.kind === "long" ? "Summarize" : "New chat with this summary"}
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Dismiss"
          onClick={dismiss}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
    </div>
  );
}
