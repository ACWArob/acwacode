/** "Let open weight do that": spotting a hand-off to the local agent, and what it hands over. */

import { withoutSharedPage } from "./sharedPage.ts";

const NAME =
  "(?:the\\s+|my\\s+)?(?:open[- ]?weights?(?:\\s+(?:model|agent))?|local(?:\\s+(?:model|agent|llm|one|ai))?|gemma|qwen)\\b";
const WHAT = "(that|this|it|these|those)\\b(?:\\s+one\\b)?";
const VERB = "(?:do|run|handle|take|execute|finish|try)";

const PHRASES = [
  `\\b(?:let|have|make)\\s+${NAME}\\s+${VERB}\\s+${WHAT}`,
  `\\b(?:give|hand|send|pass|delegate|offload)\\s+${WHAT}\\s+(?:off\\s+|over\\s+)?to\\s+${NAME}`,
  `\\b(?:use|switch to)\\s+${NAME}\\s+for\\s+${WHAT}`,
  // Addressed by name, so only at the start: "how does gemma do this" is a question.
  `^\\s*(?:(?:hey|ok|okay|please)[,\\s]+)?${NAME}[,:]?\\s+(?:please\\s+)?${VERB}\\s+${WHAT}`,
].map((source) => new RegExp(source, "iu"));

const NEGATED = /\b(?:don'?t|do not|never|not|without)\s+$/iu;
const MENTIONS_LOCAL = /\b(?:open[- ]?weights?|local (?:model|agent|llm|one|ai)|gemma|qwen)\b/iu;
// Longer messages that merely mention a local model are about it, not for it.
const MAYBE_MAX_CHARS = 240;
const STEPS_MAX_CHARS = 6000;

export type HandoffPhrase =
  | { readonly type: "yes"; readonly pronoun: string; readonly rest: string }
  /** Names a local model without a known phrase; a classifier decides. */
  | { readonly type: "maybe" }
  | { readonly type: "no" };

const trimRest = (text: string) =>
  text
    .replace(/\s+/gu, " ")
    .replace(/^[\s,.:;!?-]+|[\s,:;-]+$/gu, "")
    .replace(/^(?:(?:and|then|please|can you|could you)\b[\s,]*)+/iu, "")
    .replace(/(?:[\s,]*\b(?:and|please|can you|could you))+[.!?]*$/iu, "")
    .replace(/^[.!?]+$/u, "");

export function readHandoffPhrase(text: string): HandoffPhrase {
  // Only the user's own words can name a hand-off. A shared page also keeps the message too long
  // for the classifier, which would read all of it.
  const typed = withoutSharedPage(text);
  for (const phrase of PHRASES) {
    const match = phrase.exec(typed);
    if (match === null) continue;
    if (NEGATED.test(typed.slice(0, match.index))) return { type: "no" };
    return {
      type: "yes",
      pronoun: match[1]!.toLowerCase(),
      rest: trimRest(
        `${typed.slice(0, match.index)} ${typed.slice(match.index + match[0].length)}`,
      ),
    };
  }
  return text.length <= MAYBE_MAX_CHARS && MENTIONS_LOCAL.test(text)
    ? { type: "maybe" }
    : { type: "no" };
}

/** The commands and list items in an agent's message, or all of it when it has neither. */
export function proposedSteps(message: string): string {
  const kept: string[] = [];
  let fenced = false;
  for (const line of message.split("\n")) {
    const fence = /^\s*(?:```|~~~)/u.test(line);
    if (fence || fenced || /^\s*(?:\d+[.)]|[-*])\s+\S/u.test(line)) kept.push(line);
    if (fence) fenced = !fenced;
  }
  return (kept.length > 0 ? kept.join("\n") : message).trim().slice(0, STEPS_MAX_CHARS);
}

/**
 * What the local agent is asked to do. "That" is the steps the agent just proposed; "this"
 * with its own words after it is those words.
 */
export function handoffTask(input: {
  readonly pronoun: string;
  readonly rest: string;
  readonly lastAgentMessage: string | null;
}): string | null {
  const { pronoun, rest } = input;
  const spelledOut = rest.split(" ").length >= 3;
  if (input.lastAgentMessage === null || (pronoun === "this" && spelledOut)) {
    return rest || null;
  }
  const steps = proposedSteps(input.lastAgentMessage);
  return rest ? `${steps}\n\nAlso from the user: ${rest}` : steps;
}

const MARK = "\n\n(Sent to the local model.";

export function withHandoffHint(text: string, task: string): string {
  return `${text}${MARK} Do only the task below, exactly as written and in order. Stop and report if a step is unclear, fails, or needs a password or code you weren't given. Finish with a short report.\n\n${task})`;
}

/** The user's own words, and whether the message went to the local model. */
export function splitHandoffHint(text: string): { readonly text: string; readonly sent: boolean } {
  const at = text.indexOf(MARK);
  return at < 0 ? { text, sent: false } : { text: text.slice(0, at), sent: true };
}
