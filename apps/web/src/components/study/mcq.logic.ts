type FigureCell = string | number | boolean | null;

export type McqFigure =
  | { readonly type: "image"; readonly src: string; readonly alt?: string }
  | { readonly type: "vega-lite"; readonly spec: Record<string, unknown>; readonly alt?: string }
  | {
      readonly type: "table";
      readonly rows: ReadonlyArray<ReadonlyArray<FigureCell>>;
      readonly alt?: string;
    }
  | { readonly type: "code"; readonly text: string; readonly alt?: string };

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
  const alt = typeof value.alt === "string" ? { alt: value.alt } : {};
  switch (value.type) {
    case "image":
      if (typeof value.src === "string" && value.src.trim())
        return { type: value.type, src: value.src, ...alt };
      break;
    case "vega-lite":
      if (isRecord(value.spec)) return { type: value.type, spec: value.spec, ...alt };
      break;
    case "table":
      if (
        Array.isArray(value.rows) &&
        value.rows.length &&
        value.rows.every((row) => Array.isArray(row) && row.length && row.every(isFigureCell))
      )
        return { type: value.type, rows: value.rows, ...alt };
      break;
    case "code":
      if (typeof value.text === "string" && value.text.trim())
        return { type: value.type, text: value.text, ...alt };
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
  readonly figure?: McqFigure;
}

export interface McqQuestion {
  readonly key: string;
  readonly mcq: Mcq;
  readonly pick: number | null;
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
  const figure = parseFigure(rawFigure);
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

const MCQ_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*mcq\b[^\n]*\n([\s\S]*?)\n[ \t]*\1[`~]*[ \t]*$/gm;

function mcqsIn(markdown: string): Mcq[] {
  if (!markdown.includes("mcq")) return [];
  return Array.from(markdown.matchAll(MCQ_FENCE), (match) => parseMcq(match[2]!)).filter(
    (mcq) => mcq !== null,
  );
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
      const asked = mcqsIn(item.text);
      for (const mcq of asked) questions.push({ key: mcqKey(mcq), mcq, pick: null });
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
