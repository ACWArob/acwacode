import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { openNoteSheet } from "../components/chat/ComposerNotesButton";
import { runNoteSheetCommand } from "../components/notes/noteSheetCommands";
import { toastManager } from "../components/ui/toast";
import { rightPanelHostRef, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { matchVoiceCommand } from "./voiceCommands.logic";

type ComposerVoiceCommandContext = {
  readonly threadRef: ScopedThreadRef;
  readonly readDraft: () => string;
  readonly replaceDraft: (text: string) => void;
  /** Sends the draft as if Send were pressed. */
  readonly send: () => void;
};

/** The action a spoken command runs once dictation is idle, or null when the transcript is dictation. */
export function composerVoiceCommand(transcript: string, context: ComposerVoiceCommandContext) {
  const match = matchVoiceCommand(transcript);
  if (!match) return null;
  const { command, feedback } = match;
  const notesOpen = () =>
    selectActiveRightPanel(
      useRightPanelStore.getState().byThreadKey,
      rightPanelHostRef(context.threadRef),
    ) === "notes";
  const sendAfterRender = () => {
    // The replaced draft reaches the send path's state on the next commit.
    window.setTimeout(context.send, 0);
  };
  return (helpers: { readonly undoLastDictation: () => boolean }) => {
    let title = feedback;
    switch (command.kind) {
      case "send":
        if (!context.readDraft().trim()) {
          title = "Nothing to send";
          break;
        }
        context.send();
        return;
      case "clear":
        if (!helpers.undoLastDictation()) title = "Nothing to clear";
        break;
      case "open-notes":
        if (!notesOpen()) openNoteSheet(context.threadRef);
        break;
      case "close-notes":
        if (notesOpen()) useRightPanelStore.getState().toggle(context.threadRef, "notes");
        break;
      case "sheet":
        if (!runNoteSheetCommand(scopedThreadKey(context.threadRef), command.command)) {
          // No open sheet to act on: open one and leave the command there.
          if (!notesOpen()) openNoteSheet(context.threadRef);
          title = "Notes";
        }
        break;
      case "message": {
        const draft = context.readDraft().trimEnd();
        context.replaceDraft(draft ? `${draft}\n\n${command.text}` : command.text);
        sendAfterRender();
        return;
      }
    }
    toastManager.add({ type: "info", title, timeout: 1_500 });
  };
}
