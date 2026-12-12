import type { RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

type FigureCell = string | number | boolean | null;

type FigureDescription = { readonly alt?: string; readonly caption?: string };

export type McqFigure = FigureDescription &
  (
    | { readonly type: "image"; readonly src: string }
    | { readonly type: "vega-lite"; readonly spec: Record<string, unknown> }
    | {
        readonly type: "table";
        readonly rows: ReadonlyArray<ReadonlyArray<FigureCell>>;
      }
    | { readonly type: "code"; readonly text: string }
  );

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFigureCell(value: unknown): value is FigureCell {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function parseFigure(value: unknown): McqFigure | undefined {
  if (!isRecord(value)) return undefined;
  const description = {
    ...(typeof value.alt === "string" ? { alt: value.alt } : {}),
    ...(typeof value.caption === "string" ? { caption: value.caption } : {}),
  };
  switch (value.type) {
    case "image":
      if (typeof value.src === "string" && value.src.trim())
        return { type: value.type, src: value.src, ...description };
      break;
    case "vega-lite":
      if (isRecord(value.spec)) return { type: value.type, spec: value.spec, ...description };
      break;
    case "table":
      if (
        Array.isArray(value.rows) &&
        value.rows.length &&
        value.rows.every((row) => Array.isArray(row) && row.length && row.every(isFigureCell))
      )
        return { type: value.type, rows: value.rows, ...description };
      break;
    case "code":
      if (typeof value.text === "string" && value.text.trim())
        return { type: value.type, text: value.text, ...description };
      break;
  }
  return undefined;
}

export interface Mcq {
  readonly q: string;
  readonly choices: ReadonlyArray<string>;
  /** 0-based index of the right choice. */
  readonly answer: number;
  readonly why: string;
  readonly figure?: McqFigure | readonly McqFigure[];
}

export interface McqMarkdownFigure {
  readonly markdown: string;
  readonly caption?: string;
  readonly start: number;
  readonly end: number;
}

export interface McqQuestion {
  readonly key: string;
  readonly mcq: Mcq;
  readonly pick: number | null;
  readonly precedingFigures: readonly McqMarkdownFigure[];
}

export interface McqSession {
  readonly questions: ReadonlyArray<McqQuestion>;
  /** Where the latest "quiz me" starts, which the score counts from. */
  readonly start: number;
  /** What the agent said after the last answer without asking anything new. */
  readonly afterword: string;
}

export const MCQ_LETTERS = "ABCDEF";
export const MCQ_NEXT_MESSAGE = "Next question";

export function parseMcq(source: string): Mcq | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { q, choices, answer, why, figure: rawFigure } = value as Record<string, unknown>;
  if (typeof q !== "string" || q.trim() === "") return null;
  if (
    !Array.isArray(choices) ||
    choices.length < 2 ||
    choices.length > MCQ_LETTERS.length ||
    !choices.every((choice) => typeof choice === "string")
  ) {
    return null;
  }
  if (
    typeof answer !== "number" ||
    !Number.isInteger(answer) ||
    answer < 0 ||
    answer >= choices.length
  ) {
    return null;
  }
  const figure = Array.isArray(rawFigure)
    ? rawFigure.map(parseFigure).filter((entry) => entry !== undefined)
    : parseFigure(rawFigure);
  return {
    q,
    choices,
    answer,
    why: typeof why === "string" ? why : "",
    ...(figure ? { figure } : {}),
  };
}

/** Matches a rendered block to its question, however the Markdown indented it. */
export const mcqKey = (mcq: Mcq): string => JSON.stringify([mcq.q, mcq.choices, mcq.answer]);

const mcqMarkdownParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const CLOSED_MCQ_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*mcq\b[^\n]*\n[\s\S]*\n {0,3}\1[`~]*[ \t]*$/i;

function isFigureBlock(node: RootContent): boolean {
  if (node.type === "table" || node.type === "code") return true;
  if (node.type !== "paragraph") return false;
  const isImage = (child: (typeof node.children)[number]) =>
    child.type === "image" ||
    child.type === "imageReference" ||
    (child.type === "link" && child.children.length === 1 && child.children[0]?.type === "image");
  return (
    node.children.some(isImage) &&
    node.children.every((child) => isImage(child) || (child.type === "text" && !child.value.trim()))
  );
}

export function scanMcqMarkdown(markdown: string) {
  const questions: Array<McqQuestion & { readonly fenceStart: number }> = [];
  if (!markdown.includes("mcq")) return questions;
  const { children } = mcqMarkdownParser.parse(markdown);
  const definitions = children
    .flatMap((node) =>
      node.type === "definition"
        ? [markdown.slice(node.position?.start.offset, node.position?.end.offset)]
        : [],
    )
    .join("\n");
  let precedingFigures: McqMarkdownFigure[] = [];
  for (const [index, node] of children.entries()) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    const source = markdown.slice(start, end);
    if (node.type === "code" && node.lang === "mcq") {
      const mcq = CLOSED_MCQ_FENCE.test(source) ? parseMcq(node.value) : null;
      if (mcq)
        questions.push({ key: mcqKey(mcq), mcq, pick: null, precedingFigures, fenceStart: start });
      precedingFigures = [];
    } else if (isFigureBlock(node)) {
      const previous = children[index - 1];
      const labelStart = previous?.position?.start.offset;
      const label =
        previous?.type === "paragraph" && labelStart !== undefined
          ? markdown.slice(labelStart, previous.position?.end.offset).trim()
          : undefined;
      const caption =
        label && /^(?:\*\*|__)?(?:Table|Figure)\s+\d+\b[^\n]*$/i.test(label)
          ? label.replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, "")
          : undefined;
      precedingFigures.push({
        markdown: definitions && node.type === "paragraph" ? `${source}\n\n${definitions}` : source,
        start: caption && labelStart !== undefined ? labelStart : start,
        end,
        ...(caption ? { caption } : {}),
      });
    }
  }
  return questions;
}

function answerLetter(text: string): number | null {
  const match = /^\s*\(?([a-f])[).]?\s*$/i.exec(text);
  return match ? MCQ_LETTERS.indexOf(match[1]!.toUpperCase()) : null;
}

export function deriveMcqSession(
  rows: ReadonlyArray<{ readonly item: { readonly type: string; readonly text?: unknown } }>,
): McqSession {
  const questions: McqQuestion[] = [];
  let start = 0;
  let afterword = "";
  for (const { item } of rows) {
    if (typeof item.text !== "string") continue;
    if (item.type === "user_message") {
      afterword = "";
      if (/\bquiz me\b/i.test(item.text)) start = questions.length;
      const pick = answerLetter(item.text);
      const last = questions.at(-1);
      if (pick !== null && last?.pick === null && pick < last.mcq.choices.length) {
        questions[questions.length - 1] = { ...last, pick };
      }
    } else if (item.type === "assistant_message") {
      const asked = scanMcqMarkdown(item.text);
      questions.push(...asked);
      if (asked.length > 0) afterword = "";
      else if (questions.at(-1)?.pick != null) afterword = item.text;
    }
  }
  return { questions, start, afterword };
}

export function mcqScore(questions: ReadonlyArray<McqQuestion>) {
  const answered = questions.filter((question) => question.pick !== null);
  return {
    right: answered.filter((question) => question.pick === question.mcq.answer).length,
    answered: answered.length,
  };
}
