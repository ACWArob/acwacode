/** The Tasks and Plan composers, whose drafts open as a new chat. */
import type { ModelSelection, ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import type { HostState } from "../host.ts";
import type { DraftKind } from "./draft.ts";
import { rememberModel, useModelPrefs } from "./modelPrefs.ts";
import { startingSelection } from "./models.ts";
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
  /** The agent shown when the words were begun, so a pick elsewhere cannot swap it. */
  const [held, setHeld] = useState<ModelSelection | null>(null);
  const text = input.text ?? own;
  const write = input.setText ?? setOwn;
  const prefs = useModelPrefs();
  // Everything drafted or started here acts in the browser.
  const model = picked ?? held ?? startingSelection(input.server.config, prefs.last, true);
  const setText = (value: string) => {
    setHeld(value ? (held ?? model) : null);
    write(value);
  };
  const setModel = (selection: ModelSelection) => {
    setPicked(selection);
    void rememberModel(selection);
  };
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

  return { text, setText, model, setModel, canSend, draft, sending };
}
