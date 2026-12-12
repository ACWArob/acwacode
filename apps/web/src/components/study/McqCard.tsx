import { CheckIcon, ExpandIcon, XIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { McqFigureView, type McqFigureWorkspace } from "./McqFigure";
import { type Mcq, type McqMarkdownFigure, MCQ_LETTERS, mcqKey, parseMcq } from "./mcq.logic";

export interface McqQuizActions {
  /** Null for a block the thread's agent did not ask. */
  readonly lookup: (
    key: string,
  ) => { readonly index: number; readonly pick: number | null; readonly open: boolean } | null;
  readonly answer: (index: number, choice: number) => void;
  readonly study: (index: number) => void;
  readonly error: string | null;
  readonly figureWorkspace?: McqFigureWorkspace | undefined;
}

export const McqQuizContext = createContext<McqQuizActions | null>(null);

type RenderText = (text: string, inline: boolean) => ReactNode;

/** A question's choices, then right or wrong and why once one is picked. */
export function McqQuestionView(props: {
  readonly mcq: Mcq;
  readonly pick: number | null;
  readonly open: boolean;
  readonly large?: boolean;
  readonly figureWorkspace?: McqFigureWorkspace | undefined;
  readonly onPick: (choice: number) => void;
  readonly renderText: RenderText;
  readonly renderFigureMarkdown: (text: string) => ReactNode;
  readonly precedingFigures?: readonly McqMarkdownFigure[] | undefined;
}) {
  const { mcq, pick, open, large = false } = props;
  const answered = pick !== null;
  const figures = mcq.figure ? ("type" in mcq.figure ? [mcq.figure] : mcq.figure) : [];
  const precedingFigures = props.precedingFigures ?? [];
  return (
    <div className="flex flex-col gap-3">
      <div className={cn("font-medium", large && "[&_.chat-markdown]:text-xl")}>
        {props.renderText(mcq.q, false)}
      </div>
      {figures.length + precedingFigures.length > 0 && (
        <div
          className={cn(
            "grid min-w-0 grid-cols-1 items-start gap-4",
            figures.length + precedingFigures.length > 1 && "min-[1440px]:grid-cols-2",
          )}
        >
          {precedingFigures.map((figure) => (
            <figure key={figure.start} className="min-w-0">
              {props.renderFigureMarkdown(figure.markdown)}
              {figure.caption && (
                <figcaption className="mt-1.5 text-center text-sm text-muted-foreground">
                  {props.renderText(figure.caption, true)}
                </figcaption>
              )}
            </figure>
          ))}
          {figures.map((figure, index) => (
            <McqFigureView
              // oxlint-disable-next-line react/no-array-index-key -- figures have fixed positions within a question
              key={index}
              figure={figure}
              workspace={props.figureWorkspace}
              renderCaption={(caption) => props.renderText(caption, true)}
            />
          ))}
        </div>
      )}
      <div className={cn("flex flex-col", large ? "gap-3" : "gap-2")}>
        {mcq.choices.map((choice, index) => {
          const right = answered && index === mcq.answer;
          const wrong = answered && index === pick && !right;
          return (
            <button
              // oxlint-disable-next-line react/no-array-index-key -- the position is the letter
              key={index}
              type="button"
              disabled={!open}
              aria-pressed={index === pick}
              data-result={right ? "right" : wrong ? "wrong" : undefined}
              // A focused composer must not blur and move the choice before the tap lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => props.onPick(index)}
              className={cn(
                "flex w-full touch-manipulation items-center gap-3 rounded-xl border bg-card px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                large ? "min-h-16 text-lg" : "min-h-12",
                open && "cursor-pointer hover:bg-accent active:bg-accent",
                right && "border-success bg-success/10",
                wrong && "border-destructive bg-destructive/10",
                answered && !right && !wrong && "opacity-60",
              )}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold">
                {right ? (
                  <CheckIcon aria-label="Right" className="size-4 text-success" />
                ) : wrong ? (
                  <XIcon aria-label="Wrong" className="size-4 text-destructive" />
                ) : (
                  MCQ_LETTERS[index]
                )}
              </span>
              <span className="min-w-0 flex-1">{props.renderText(choice, true)}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div
          role="status"
          className={cn("flex flex-col gap-1", large && "text-lg [&_.chat-markdown]:text-base")}
        >
          <p
            className={cn(
              "font-semibold",
              pick === mcq.answer ? "text-success-foreground" : "text-destructive-foreground",
            )}
          >
            {pick === mcq.answer ? "Correct" : `Not quite. It is ${MCQ_LETTERS[mcq.answer]}.`}
          </p>
          {mcq.why ? <div>{props.renderText(mcq.why, false)}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

/** An `mcq` fence in chat. Anywhere without a quiz it stays a code block. */
export function McqCodeBlock(props: {
  readonly source: string;
  readonly isStreaming: boolean;
  readonly renderText: RenderText;
  readonly renderFigureMarkdown: (text: string) => ReactNode;
  readonly precedingFigures?: readonly McqMarkdownFigure[] | undefined;
  readonly children: ReactNode;
}) {
  const quiz = use(McqQuizContext);
  if (!quiz) return props.children;
  const mcq = parseMcq(props.source);
  if (!mcq) {
    // The half-written JSON would show the answer.
    return props.isStreaming ? (
      <p className="text-muted-foreground">Writing a question…</p>
    ) : (
      props.children
    );
  }
  const found = quiz.lookup(mcqKey(mcq));
  return (
    <div data-mcq-card="" className="my-2 flex flex-col gap-2 rounded-2xl border p-3">
      <McqQuestionView
        mcq={mcq}
        figureWorkspace={quiz.figureWorkspace}
        pick={found?.pick ?? null}
        open={found?.open ?? false}
        onPick={(choice) => found && quiz.answer(found.index, choice)}
        precedingFigures={props.precedingFigures}
        renderFigureMarkdown={props.renderFigureMarkdown}
        renderText={props.renderText}
      />
      {found ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-destructive-foreground">
            {found.open ? quiz.error : null}
          </span>
          <Button variant="ghost" size="lg" onClick={() => quiz.study(found.index)}>
            <ExpandIcon />
            Full screen
          </Button>
        </div>
      ) : null}
    </div>
  );
}
