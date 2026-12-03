import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { serverEnvironment } from "../../state/server";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { firstUpdateSentence } from "./updates.logic";

export function UpdateSummary({
  threadRef,
  messageKey,
  text,
  action,
}: {
  threadRef: ScopedThreadRef;
  messageKey: string;
  text: string;
  action: string;
}) {
  const result = useAtomValue(
    serverEnvironment.summarizeUpdate({
      environmentId: threadRef.environmentId,
      input: {
        messageKey: messageKey.slice(0, 256),
        text: text.slice(0, 6000),
        action: action.slice(0, 500),
      },
    }),
  );
  const summary = AsyncResult.getOrElse(result, () => null);
  return <p className="text-sm font-medium">{summary ?? firstUpdateSentence(text)}</p>;
}

export function UpdatesMessage({
  threadRef,
  text,
  cwd,
}: {
  threadRef: ScopedThreadRef;
  text: string;
  cwd: string | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "message" });
  const preview = text.trim().split("\n").slice(0, 3).join("\n").slice(0, 320);
  const canExpand = preview !== text.trim();
  return (
    <div className="space-y-2">
      <div className={expanded ? "max-h-72 overflow-auto" : undefined}>
        <ChatMarkdown
          text={expanded ? text : preview}
          cwd={cwd}
          threadRef={threadRef}
          environmentId={threadRef.environmentId}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {canExpand && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Read less" : "Read more"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => copyToClipboard(text)}>
          {isCopied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
