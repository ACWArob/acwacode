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
  | { readonly kind: "sheet"; readonly command: NoteSheetCommand }
  | { readonly kind: "message"; readonly text: string };

type VoiceCommandEntry = {
  readonly phrases: ReadonlyArray<string>;
  readonly command: VoiceCommand;
  /** Shown briefly after the command runs. */
  readonly feedback: string;
};

const sheet = (command: NoteSheetCommand): VoiceCommand => ({ kind: "sheet", command });
const message = (text: string): VoiceCommand => ({ kind: "message", text });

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
  },
  {
    phrases: ["work it out", "work this out", "solve it", "show me the solution"],
    command: message("Work it out on a new page."),
    feedback: "Asked for the solution",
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
  },
  {
    phrases: ["similar", "my turn", "similar problem", "give me a similar problem"],
    command: message("Give me a similar problem to try myself."),
    feedback: "Asked for a similar problem",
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
  // Commands are a few words; a long utterance is dictation even if it ends like one.
  if (!normalized || normalized.split(" ").length > 7) return null;
  const entry = byPhrase.get(normalized) ?? byPhrase.get(stripCourtesy(normalized));
  return entry ? { command: entry.command, feedback: entry.feedback } : null;
}
