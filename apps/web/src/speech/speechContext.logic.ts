/** Names people say to and about their agents, which speech models rarely spell right. */
export const AGENT_NAME_HINTS = ["kotrai", "Claude", "Codex", "Gemini", "Grok", "DeepSeek", "GPT"];

const MAX_TERMS = 24;
const SCANNED_MESSAGES = 8;
const SCANNED_CHARACTERS = 6_000;

// Long words that carry no subject of their own.
const PLAIN_LONG_WORDS = new Set([
  "something",
  "everything",
  "anything",
  "important",
  "different",
  "following",
  "including",
  "otherwise",
  "therefore",
  "understand",
  "basically",
  "actually",
  "probably",
  "currently",
  "because",
  "question",
  "questions",
  "information",
  "remember",
  "together",
  "sometimes",
  "yourself",
  "whatever",
  "according",
  "available",
  "necessary",
  "particular",
  "completely",
  "definitely",
  "additional",
]);

const TOKEN = /[\p{L}][\p{L}\p{N}'’+#-]*[\p{L}\p{N}+#]|[\p{L}]/gu;

/**
 * Terms from the thread's latest messages worth hinting to the speech model: names, acronyms,
 * mixed-case or numbered identifiers, and long subject words, most frequent first.
 */
export function speechContextTerms(input: {
  readonly title?: string | null | undefined;
  readonly messages: ReadonlyArray<{ readonly text: string }>;
}): string[] {
  const text = input.messages
    .slice(-SCANNED_MESSAGES)
    .map((message) => message.text)
    .join("\n")
    .slice(-SCANNED_CHARACTERS)
    // Code, links, and paths are read, not spoken.
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/\S*[/\\]\S*/g, " ");
  const counts = new Map<string, { term: string; count: number }>();
  for (const match of text.matchAll(TOKEN)) {
    const term = match[0].replace(/['’]s$/, "");
    // Messages join with a line break, so the start of each counts as a sentence start.
    const before = text.slice(0, match.index).replace(/[^\S\n]+$/, "");
    const sentenceStart = before === "" || /[.!?:\n#*>|-]$/.test(before);
    const lower = term.toLowerCase();
    const distinctive =
      /\d/.test(term) ||
      /\p{Lu}.*\p{Lu}/u.test(term.slice(1)) ||
      /^\p{Lu}{2,}$/u.test(term) ||
      (!sentenceStart && /^\p{Lu}/u.test(term) && term.length > 2) ||
      (term.length >= 9 && !PLAIN_LONG_WORDS.has(lower));
    if (!distinctive || term.length > 40) continue;
    const entry = counts.get(lower);
    if (entry) entry.count += 1;
    else counts.set(lower, { term, count: 1 });
  }
  const terms = [...counts.values()]
    .toSorted((left, right) => right.count - left.count)
    .map(({ term }) => term);
  const title = input.title?.replace(/\s+/g, " ").trim();
  return [...(title && title.length <= 50 ? [title] : []), ...terms].slice(0, MAX_TERMS);
}
