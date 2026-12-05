export type NoteSheetCommand =
  | "next-page"
  | "previous-page"
  | "new-page"
  | "undo"
  | "redo"
  | "ask-about-page"
  | "save-pdf";

export type VoiceCommand =
  | { readonly kind: "send" }
  | { readonly kind: "clear" }
  | { readonly kind: "open-notes" }
  | { readonly kind: "close-notes" }
  | { readonly kind: "focus-mode"; readonly enabled: boolean }
  | { readonly kind: "sheet"; readonly command: NoteSheetCommand }
  | { readonly kind: "message"; readonly text: string };

type VoiceCommandEntry = {
  readonly phrases: ReadonlyArray<string>;
  readonly command: VoiceCommand;
  /** Shown briefly after the command runs. */
  readonly feedback: string;
  /** What a phrase followed by a note-sheet tail ("... on the sheet") does instead. */
  readonly onSheet?: { readonly command: VoiceCommand; readonly feedback: string };
};

const sheet = (command: NoteSheetCommand): VoiceCommand => ({ kind: "sheet", command });
const message = (text: string): VoiceCommand => ({ kind: "message", text });
const onSheet = (text: string, feedback: string) => ({ command: message(text), feedback });

/** Every spoken command. A transcript matches only when it is one of these phrases as a whole. */
export const VOICE_COMMANDS: ReadonlyArray<VoiceCommandEntry> = [
  { phrases: ["send", "send it"], command: { kind: "send" }, feedback: "Sent" },
  { phrases: ["clear", "scratch that"], command: { kind: "clear" }, feedback: "Cleared" },
  {
    phrases: ["start study mode", "study mode", "open notes", "open the notes"],
    command: { kind: "open-notes" },
    feedback: "Notes",
  },
  {
    phrases: ["close notes", "close the notes"],
    command: { kind: "close-notes" },
    feedback: "Notes closed",
  },
  {
    phrases: ["focus mode", "enter focus mode", "start focus mode", "turn on focus mode"],
    command: { kind: "focus-mode", enabled: true },
    feedback: "Focus mode on",
  },
  {
    phrases: ["exit focus mode", "leave focus mode", "stop focus mode", "turn off focus mode"],
    command: { kind: "focus-mode", enabled: false },
    feedback: "Focus mode off",
  },
  { phrases: ["next page"], command: sheet("next-page"), feedback: "Next page" },
  {
    phrases: ["previous page", "page back", "last page"],
    command: sheet("previous-page"),
    feedback: "Previous page",
  },
  { phrases: ["new page"], command: sheet("new-page"), feedback: "New page" },
  { phrases: ["undo"], command: sheet("undo"), feedback: "Undo" },
  { phrases: ["redo"], command: sheet("redo"), feedback: "Redo" },
  {
    phrases: ["ask about this page", "ask about the page"],
    command: sheet("ask-about-page"),
    feedback: "Asking about this page",
  },
  { phrases: ["save pdf", "save as pdf"], command: sheet("save-pdf"), feedback: "Saving PDF" },
  {
    phrases: ["example", "give me an example", "example question", "give me an example question"],
    command: message("Give me an example question."),
    feedback: "Asked for an example",
    onSheet: onSheet("Give me an example on the note sheet.", "Asked for an example on the sheet"),
  },
  {
    phrases: ["work it out", "work this out", "solve it", "show me the solution"],
    command: message("Work it out."),
    feedback: "Asked for the solution",
    onSheet: onSheet("Work it out on the note sheet.", "Asked for the solution on the sheet"),
  },
  {
    phrases: ["worksheet", "give me a worksheet"],
    command: message("Give me a worksheet."),
    feedback: "Asked for a worksheet",
    onSheet: onSheet("Put a worksheet on the note sheet.", "Asked for a worksheet on the sheet"),
  },
  {
    phrases: ["tell me the answer", "what's the answer", "what is the answer", "just the answer"],
    command: message("Tell me just the final answer."),
    feedback: "Asked for the answer",
  },
  {
    phrases: ["help", "help me", "i'm stuck", "i am stuck"],
    command: message("I'm stuck. Help me with the next step."),
    feedback: "Asked for help",
  },
  {
    phrases: ["hint", "give me a hint", "another hint"],
    command: message("Give me a hint."),
    feedback: "Asked for a hint",
    onSheet: onSheet("Give me a hint on the note sheet.", "Asked for a hint on the sheet"),
  },
  {
    phrases: ["similar", "my turn", "similar problem", "give me a similar problem"],
    command: message("Give me a similar problem to try myself."),
    feedback: "Asked for a similar problem",
    onSheet: onSheet(
      "Give me a similar problem on the note sheet.",
      "Asked for a similar problem on the sheet",
    ),
  },
  {
    phrases: ["easier", "make it easier"],
    command: message("Make it easier."),
    feedback: "Asked for easier",
  },
  {
    phrases: ["harder", "make it harder"],
    command: message("Make it harder."),
    feedback: "Asked for harder",
  },
  {
    phrases: ["check my work", "check this"],
    command: message("Check my work."),
    feedback: "Checking your work",
  },
];

// Courtesy words around a command still count as the command; anything else is dictation.
const LEADING = ["ok", "okay", "please", "hey kotrai", "kotrai"];
const TRAILING = ["please", "thanks", "thank you", "now"];
// Said after a study phrase, these send its note-sheet version instead of the chat one.
const SHEET_TAILS = [
  "on the sheet",
  "on my sheet",
  "on the note sheet",
  "on the notesheet",
  "on the page",
  "on a new page",
  "on paper",
  "on the pdf",
  "on my notes",
];

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/'(?!\p{L})|(?<!\p{L})'/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripCourtesy(text: string) {
  let current = text;
  for (const word of LEADING)
    if (current.startsWith(`${word} `)) current = current.slice(word.length + 1);
  for (const word of TRAILING)
    if (current.endsWith(` ${word}`)) current = current.slice(0, -word.length - 1);
  return current;
}

const byPhrase = new Map(
  VOICE_COMMANDS.flatMap((entry) => entry.phrases.map((phrase) => [normalize(phrase), entry])),
);

/** The command a finished transcript speaks, or null when it is dictation. */
export function matchVoiceCommand(
  transcript: string,
): { readonly command: VoiceCommand; readonly feedback: string } | null {
  const normalized = normalize(transcript);
  if (!normalized) return null;
  const words = normalized.split(" ").length;
  // Commands are a few words; a long utterance is dictation even if it ends like one.
  if (words <= 7) {
    const entry = byPhrase.get(normalized) ?? byPhrase.get(stripCourtesy(normalized));
    if (entry) return { command: entry.command, feedback: entry.feedback };
  }
  return words <= 10 ? matchSheetVariant(stripCourtesy(normalized)) : null;
}

function matchSheetVariant(text: string) {
  for (const tail of SHEET_TAILS) {
    if (!text.endsWith(` ${tail}`)) continue;
    const base = text.slice(0, -tail.length - 1);
    const sheetVersion = (byPhrase.get(base) ?? byPhrase.get(stripCourtesy(base)))?.onSheet;
    if (sheetVersion) return sheetVersion;
  }
  return null;
}
