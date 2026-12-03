import type { NoteSheetCommand } from "../../speech/voiceCommands.logic";

export type { NoteSheetCommand };

/** What the open note sheet does for each spoken command; a missing handler means "not here". */
export type NoteSheetCommandHandlers = Partial<Record<NoteSheetCommand, () => void>>;

const handlersByThread = new Map<string, NoteSheetCommandHandlers>();

/** The open sheet of `threadKey` (`scopedThreadKey(threadRef)`) offers its commands until unregistered. */
export function registerNoteSheetCommands(
  threadKey: string,
  handlers: NoteSheetCommandHandlers,
): () => void {
  handlersByThread.set(threadKey, handlers);
  return () => {
    if (handlersByThread.get(threadKey) === handlers) handlersByThread.delete(threadKey);
  };
}

/** True while the thread's sheet is mounted here. */
export function isNoteSheetOpen(threadKey: string): boolean {
  return handlersByThread.has(threadKey);
}

/** Runs the command on the thread's open sheet; false when no sheet is open or it lacks the command. */
export function runNoteSheetCommand(threadKey: string, command: NoteSheetCommand): boolean {
  const handler = handlersByThread.get(threadKey)?.[command];
  if (!handler) return false;
  handler();
  return true;
}
