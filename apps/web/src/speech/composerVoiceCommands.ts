import type { ScopedThreadRef } from "@t3tools/contracts";

import { toastManager } from "../components/ui/toast";
import { setStudyFocusMode, studyFocusModeAvailableHere } from "../studyFocusMode";
import { routeSpokenViewCommand } from "./remoteUiCommands";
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
      case "close-notes":
        title = routeSpokenViewCommand(context.threadRef, command.kind);
        break;
      case "sheet":
        title = routeSpokenViewCommand(context.threadRef, command.command);
        break;
      case "focus-mode":
        // This device's layout only; phones keep their own chrome.
        if (studyFocusModeAvailableHere()) setStudyFocusMode(command.enabled);
        else title = "Focus mode needs a wider screen";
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
