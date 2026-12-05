/** The Tasks and Plan composers, whose drafts open as a new chat. */
import type { ModelSelection, ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import type { HostState } from "../host.ts";
import type { DraftKind } from "./draft.ts";
import { defaultSelection } from "./models.ts";
import { sendChat } from "./send.ts";
import type { PanelTab } from "./ShareTab.tsx";
import { errorText } from "./ui.tsx";
import type { Server } from "./useServer.ts";

export function useDraftComposer(input: {
  readonly server: Server;
  readonly host: HostState | undefined;
  readonly tab: PanelTab | null;
  readonly onOpen: (threadId: ThreadId) => void;
  readonly setError: (message: string) => void;
  /** Given when the words live higher up, so other things can fill them in. */
  readonly text?: string;
  readonly setText?: (text: string) => void;
}) {
  const [own, setOwn] = useState("");
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [sending, setSending] = useState(false);
  const text = input.text ?? own;
  const setText = input.setText ?? setOwn;
  const model = picked ?? defaultSelection(input.server.config);
  const canSend = Boolean(input.server.client && model && !sending && text.trim());

  const draft = async (kind: DraftKind) => {
    if (!canSend) return false;
    setSending(true);
    try {
      const threadId = await sendChat({ ...input, chat: null, text, model: model!, draft: kind });
      setText("");
      input.setError("");
      input.onOpen(threadId);
      return true;
    } catch (cause) {
      input.setError(errorText(cause, "That did not reach kotrai."));
      return false;
    } finally {
      setSending(false);
    }
  };

  return { text, setText, model, setModel: setPicked, canSend, draft };
}
