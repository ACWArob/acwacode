import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type RemoteUiCommand,
  type RemoteUiCommandKind,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect } from "react";

import { openNoteSheet } from "../components/chat/ComposerNotesButton";
import { requestNoteSheetJump } from "../components/chat/noteSheetJump";
import { isNoteSheetOpen, runNoteSheetCommand } from "../components/notes/noteSheetCommands";
import { noteSheetSavedElsewhere } from "../components/notes/useNoteSheetSync";
import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { rightPanelHostRef, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { decideRemoteUiCommand, remoteUiCommandFeedback } from "./remoteUiCommands.logic";
import { readCallScreenOpen } from "./voiceCall.logic";

/** This tab; the server never sends a client its own commands back. */
const CLIENT_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const sendCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:ui:send-command",
  tag: WS_METHODS.uiSendCommand,
});

const commandStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:ui:commands",
  tag: WS_METHODS.uiSubscribeCommands,
  // Stream atoms publish only the last value per chunk; every command must arrive.
  transform: (stream) => stream.pipe(Stream.rechunk(1)),
});

/** Threads whose chat is on screen here, counted because side chats can show one twice. */
const visibleThreads = new Map<string, number>();

const isSheetCommand = (command: RemoteUiCommandKind) =>
  command !== "open-notes" &&
  command !== "close-notes" &&
  command !== "go-to-page" &&
  command !== "sheet-saved";

function notesOpen(threadRef: ScopedThreadRef): boolean {
  return (
    selectActiveRightPanel(
      useRightPanelStore.getState().byThreadKey,
      rightPanelHostRef(threadRef),
    ) === "notes"
  );
}

function receive(environmentId: EnvironmentId, received: RemoteUiCommand): void {
  const threadRef = scopeThreadRef(environmentId, received.threadId);
  const threadKey = scopedThreadKey(threadRef);
  const { command } = received;
  if (command === "sheet-saved") {
    if (received.revision !== undefined && visibleThreads.has(threadKey)) {
      noteSheetSavedElsewhere(threadRef, received.revision);
    }
    return;
  }
  const action = decideRemoteUiCommand({
    origin: "remote",
    command,
    hasLocalSheet: notesOpen(threadRef),
    isCallScreen: readCallScreenOpen(),
    ageMs: Date.now() - received.issuedAt,
    sameThreadVisible: visibleThreads.has(threadKey),
  });
  let title = `${remoteUiCommandFeedback(command)} (from another device)`;
  switch (action) {
    case "run-locally":
      if (command === "go-to-page") {
        const { pageIndex } = received;
        if (pageIndex === undefined || !isNoteSheetOpen(threadKey)) return;
        // A copy that is behind gets a short while to fetch the page; the revision is unused.
        const expiresAt = Date.now() + 10_000;
        requestNoteSheetJump(threadKey, { pageIndex, revision: 0, expiresAt });
        title = `Turned to page ${pageIndex + 1}`;
        break;
      }
      // Open notes in the store do not mean a mounted sheet; only a mounted one runs it.
      if (!isSheetCommand(command) || !runNoteSheetCommand(threadKey, command)) return;
      break;
    case "reveal":
      useRightPanelStore.getState().revealNotes(threadRef);
      break;
    case "hide":
      useRightPanelStore.getState().toggle(threadRef, "notes");
      break;
    default:
      return;
  }
  toastManager.add({ type: "info", title, timeout: 1_500 });
}

const commandSyncAtom = Atom.family((environmentId: EnvironmentId) => {
  const stream = commandStream({ environmentId, input: { clientId: CLIENT_ID } });
  return Atom.make((get) => {
    get.subscribe(stream, (result) => {
      if (AsyncResult.isSuccess(result)) receive(environmentId, result.value);
    });
    get.mount(stream);
  }).pipe(Atom.withLabel(`ui:remote-commands:${environmentId}`));
});

const inactiveAtom = Atom.make(() => undefined);

/** Carries out commands from the user's other devices while this thread is on screen. */
export function useRemoteUiCommands(threadRef: ScopedThreadRef | null): void {
  useAtomValue(threadRef === null ? inactiveAtom : commandSyncAtom(threadRef.environmentId));
  const threadKey = threadRef === null ? null : scopedThreadKey(threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the module-level command receiver which threads are on screen
  useEffect(() => {
    if (threadKey === null) return;
    visibleThreads.set(threadKey, (visibleThreads.get(threadKey) ?? 0) + 1);
    return () => {
      const count = (visibleThreads.get(threadKey) ?? 1) - 1;
      if (count > 0) visibleThreads.set(threadKey, count);
      else visibleThreads.delete(threadKey);
    };
  }, [threadKey]);
}

/** Asks the user's other devices showing this thread to carry out `command`. */
function sendRemoteUiCommand(threadRef: ScopedThreadRef, command: RemoteUiCommandKind): void {
  void runAtomCommand(
    appAtomRegistry,
    sendCommand,
    {
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        command,
        originClientId: CLIENT_ID,
        issuedAt: Date.now(),
      },
    },
    { label: "remote ui command" },
  );
}

/**
 * Carries out a spoken view command where the thread's sheet is: here when it is open on this
 * device, otherwise on the user's other devices. Returns the toast to show.
 */
export function routeSpokenViewCommand(
  threadRef: ScopedThreadRef,
  command: RemoteUiCommandKind,
): string {
  const feedback = remoteUiCommandFeedback(command);
  const action = decideRemoteUiCommand({
    origin: "spoken",
    command,
    // Running is how a sheet command learns a sheet is mounted; it acts only when one is.
    hasLocalSheet: isSheetCommand(command)
      ? runNoteSheetCommand(scopedThreadKey(threadRef), command)
      : notesOpen(threadRef),
    isCallScreen: readCallScreenOpen(),
    ageMs: 0,
    sameThreadVisible: true,
  });
  switch (action) {
    case "run-locally":
      if (command === "close-notes") useRightPanelStore.getState().toggle(threadRef, "notes");
      return feedback;
    case "send-remote-and-open":
      sendRemoteUiCommand(threadRef, command);
      openNoteSheet(threadRef);
      return feedback;
    case "send-remote":
      sendRemoteUiCommand(threadRef, command);
      return `${feedback} (sent to your other devices)`;
    default:
      return feedback;
  }
}
