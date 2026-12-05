/** The line a browser call leaves in its chat, in words: "Clicked “Apply”". */
import type { AgentBrowserRequest, AgentBrowserResponse } from "@t3tools/contracts";

export interface BrowserAction {
  readonly id: string;
  /** When the call started, by this machine's clock. */
  readonly at: number;
  readonly label: string;
  /** Why it did not happen. */
  readonly detail?: string;
  readonly state: "running" | "done" | "failed";
}

type Answer = Pick<AgentBrowserResponse, "error">;

const MAX_PER_CHAT = 100;
const MAX_CHATS = 30;
const WORDS_CHARS = 60;

const clip = (words: string) =>
  words.length > WORDS_CHARS ? `${words.slice(0, WORDS_CHARS)}…` : words;

/** Host and path only: a query can carry a token. */
const place = (url: string) => {
  try {
    const { host, pathname } = new URL(url);
    return clip(`${host}${pathname === "/" ? "" : pathname}`);
  } catch {
    return clip(url);
  }
};

/**
 * `target` is the name of the element the page acted on, or refused to. What was typed is never
 * part of the line.
 */
export function actionLine(
  request: Pick<AgentBrowserRequest, "operation" | "input">,
  answer: Answer | null,
  target: string | undefined,
): Pick<BrowserAction, "label" | "detail" | "state"> {
  const input = request.input as {
    url?: string;
    value?: string;
    text?: string;
    submit?: boolean;
    keepOpen?: boolean;
    direction?: string;
  };
  const name = target ? `“${clip(target)}”` : "an element";
  const [running, done, failed] = ((): [string, string, string] => {
    switch (request.operation) {
      case "open": {
        const url = place(input.url ?? "");
        return [`Opening ${url}`, `Opened ${url}`, `Could not open ${url}`];
      }
      case "read":
        return ["Reading the page", "Read the page", "Could not read the page"];
      case "click":
        return ["Clicking", `Clicked ${name}`, `Could not click ${name}`];
      case "type":
        return [
          "Typing",
          `Typed into ${name}${input.submit ? " and submitted" : ""}`,
          `Could not type into ${name}`,
        ];
      case "select":
        return [
          "Choosing",
          `Chose “${clip(input.value ?? "")}” in ${name}`,
          `Could not choose in ${name}`,
        ];
      case "scroll": {
        const way = input.direction === "up" ? "up" : "down";
        return ["Scrolling", `Scrolled ${way}`, `Could not scroll ${way}`];
      }
      case "upload":
        return ["Attaching a file", `Attached a file to ${name}`, `Could not attach a file`];
      case "screenshot":
        return ["Taking a screenshot", "Took a screenshot", "Could not take a screenshot"];
      case "wait": {
        const what = input.text ? ` for “${clip(input.text)}”` : "";
        return [`Waiting${what}`, `Waited${what}`, `Gave up waiting${what}`];
      }
      case "done":
        return [
          "Finishing",
          input.keepOpen ? "Left the tab for you" : "Closed its tab",
          "Could not close its tab",
        ];
    }
  })();
  if (answer === null) return { label: running, state: "running" };
  if (!answer.error) return { label: done, state: "done" };
  return { label: failed, detail: answer.error.message, state: "failed" };
}

export type ActionLog = Record<string, Array<BrowserAction>>;

/** Adds a chat's line, or replaces the one with its id. Old lines and old chats fall away. */
export function logAction(log: ActionLog, threadId: string, action: BrowserAction): void {
  const lines = (log[threadId] ??= []);
  const index = lines.findIndex((line) => line.id === action.id);
  if (index >= 0) lines[index] = action;
  else lines.push(action);
  if (lines.length > MAX_PER_CHAT) lines.splice(0, lines.length - MAX_PER_CHAT);
  const chats = Object.keys(log);
  if (chats.length <= MAX_CHATS) return;
  const oldest = chats.toSorted((a, b) => log[a]!.at(-1)!.at - log[b]!.at(-1)!.at)[0]!;
  delete log[oldest];
}
