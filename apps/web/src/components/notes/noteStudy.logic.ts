export interface NoteSheetAttachOptions {
  /** Send the message right away instead of leaving it in the composer. */
  readonly send?: boolean;
}

/** Puts note-sheet pages (and a prompt) into the thread's composer, or sends them. */
export type NoteSheetAttachPages = (
  files: File[],
  prompt?: string,
  options?: NoteSheetAttachOptions,
) => void | Promise<void>;

/** Left in the composer with the pages, so the user can say which pages or topics to use. */
export const CHEAT_SHEET_PROMPT =
  "Make a one-page exam cheat sheet from these note sheet pages with note_sheet_make_cheatsheet: my key formulas, definitions and worked patterns, as dense as stays readable.";

export const ASK_SELECTION_PROMPT = "Explain this part of my notes.";

export type StudyAction = "hint" | "check" | "solution";

/**
 * The study bar's messages. The answer comes in the chat by default; the agent writes on the
 * sheet only when the paper variant asks it to.
 */
export const STUDY_ACTIONS: ReadonlyArray<{
  readonly action: StudyAction;
  readonly label: string;
  readonly chat: string;
  readonly paper: string | null;
}> = [
  {
    action: "hint",
    label: "Hint",
    chat: "Give me a hint.",
    paper: "Give me a hint on the note sheet.",
  },
  { action: "check", label: "Check", chat: "Check my work.", paper: null },
  {
    action: "solution",
    label: "Solution",
    chat: "Work it out.",
    paper: "Work it out on the note sheet.",
  },
];

/** The message for an action; the chat message when the action has no paper variant. */
export function studyPrompt(action: StudyAction, onPaper: boolean): string {
  const entry = STUDY_ACTIONS.find((candidate) => candidate.action === action)!;
  return (onPaper ? entry.paper : null) ?? entry.chat;
}

/**
 * Check sends only its message, exactly like typing "Check my work": the send path then attaches
 * the iPad's live page. Nothing on the sheet is saved, loaded or rendered for it.
 */
export function studyAttachesPage(action: StudyAction): boolean {
  return action !== "check";
}
