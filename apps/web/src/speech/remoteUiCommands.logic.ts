import type { RemoteUiCommandKind } from "@t3tools/contracts";

import { VOICE_COMMANDS } from "./voiceCommands.logic";

/** Older commands are page flips a waking or reconnecting device must not replay. */
export const REMOTE_UI_COMMAND_MAX_AGE_MS = 5_000;

export type RemoteUiCommandAction =
  /** Carry it out on this device's sheet or panel. */
  | "run-locally"
  /** Hand it to the user's other devices. */
  | "send-remote"
  /** Hand it to the other devices and open the notes here too. */
  | "send-remote-and-open"
  /** Show this device's notes panel for the thread. */
  | "reveal"
  /** Hide this device's notes panel for the thread. */
  | "hide"
  | "ignore";

export interface RemoteUiCommandSituation {
  /** Spoken on this device, or received from another one. */
  readonly origin: "spoken" | "remote";
  readonly command: RemoteUiCommandKind;
  /** This device shows the thread's note sheet. */
  readonly hasLocalSheet: boolean;
  /** The call screen covers this device, so no panel opens behind it. */
  readonly isCallScreen: boolean;
  /** How long ago the command was issued; 0 when spoken here. */
  readonly ageMs: number;
  /** This device is showing the command's thread. */
  readonly sameThreadVisible: boolean;
}

/** A device with the sheet acts alone; one without it hands the command to the others. */
export function decideRemoteUiCommand(situation: RemoteUiCommandSituation): RemoteUiCommandAction {
  const { command, hasLocalSheet, isCallScreen } = situation;
  if (situation.origin === "spoken") {
    if (command === "open-notes") {
      if (hasLocalSheet) return "run-locally";
      return isCallScreen ? "send-remote" : "send-remote-and-open";
    }
    return hasLocalSheet ? "run-locally" : "send-remote";
  }
  if (situation.ageMs > REMOTE_UI_COMMAND_MAX_AGE_MS) return "ignore";
  switch (command) {
    case "open-notes":
      return situation.sameThreadVisible && !hasLocalSheet && !isCallScreen ? "reveal" : "ignore";
    case "close-notes":
      return situation.sameThreadVisible && hasLocalSheet ? "hide" : "ignore";
    default:
      return hasLocalSheet ? "run-locally" : "ignore";
  }
}

/** The toast a voice command shows where it runs. */
export function remoteUiCommandFeedback(command: RemoteUiCommandKind): string {
  const entry = VOICE_COMMANDS.find(({ command: voice }) =>
    voice.kind === "sheet" ? voice.command === command : voice.kind === command,
  );
  return entry?.feedback ?? "Notes";
}
