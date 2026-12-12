import { ShrinkIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { deriveMcqSession, MCQ_LETTERS, MCQ_NEXT_MESSAGE, mcqScore } from "./mcq.logic";
import { McqQuestionView, McqQuizContext, type McqQuizActions } from "./McqCard";

import type { McqFigureWorkspace } from "./McqFigure";

interface LocalState {
  readonly threadKey: string | null;
  /** Taps the thread does not show yet, by question. */
  readonly picks: Readonly<Record<string, number>>;
  /** The question on the full screen; one past the last while waiting for the next. */
  readonly shown: number | null;
  readonly asking: boolean;
  readonly error: string | null;
}

const initialState = (threadKey: string | null): LocalState => ({
  threadKey,
  picks: {},
  shown: null,
  asking: false,
  error: null,
});

const renderText = (text: string, inline: boolean) => (
  <ChatMarkdown text={text} cwd={undefined} inline={inline} forceMath />
);

/** Runs the thread's `mcq` cards and their full-screen view. Answers go out as plain messages. */
export function McqQuiz(props: {
  readonly threadKey: string | null;
  readonly rows: Parameters<typeof deriveMcqSession>[0];
  readonly busy: boolean;
  readonly figureWorkspace?: McqFigureWorkspace | undefined;
  readonly send: ((text: string) => Promise<void>) | undefined;
  readonly children: ReactNode;
}) {
  const [stored, setStored] = useState(() => initialState(props.threadKey));
  const state = stored.threadKey === props.threadKey ? stored : initialState(props.threadKey);
  const update = (change: (current: LocalState) => Partial<LocalState>) =>
    setStored((current) => {
      const base = current.threadKey === props.threadKey ? current : initialState(props.threadKey);
      return { ...base, ...change(base) };
    });

  const session = deriveMcqSession(props.rows);
  const pickId = (index: number) => `${index}:${session.questions[index]!.key}`;
  const questions = session.questions.map((question, index) => ({
    ...question,
    pick: question.pick ?? state.picks[pickId(index)] ?? null,
  }));
  const isOpen = (index: number) =>
    props.send !== undefined && index === questions.length - 1 && questions[index]!.pick === null;

  const answer = (index: number, choice: number) => {
    if (!props.send || !isOpen(index)) return;
    const id = pickId(index);
    update((current) => ({
      picks: { ...current.picks, [id]: choice },
      asking: true,
      error: null,
    }));
    props.send(MCQ_LETTERS[choice]!).then(
      () => update(() => ({ asking: false })),
      () =>
        update((current) => {
          const picks = { ...current.picks };
          delete picks[id];
          return { picks, asking: false, error: "That didn't send. Tap again." };
        }),
    );
  };

  const ask = () => {
    if (!props.send) return;
    update(() => ({ shown: questions.length, asking: true, error: null }));
    props.send(MCQ_NEXT_MESSAGE).then(
      () => update(() => ({ asking: false })),
      () => update(() => ({ asking: false, error: "That didn't send. Tap again." })),
    );
  };

  const actions: McqQuizActions = {
    lookup: (key) => {
      const index = questions.findLastIndex((question) => question.key === key);
      if (index < 0) return null;
      return { index, pick: questions[index]!.pick, open: isOpen(index) };
    },
    answer,
    study: (index) => update(() => ({ shown: index })),
    error: state.error,
    figureWorkspace: props.figureWorkspace,
  };

  const shown = state.shown;
  const current = shown === null ? undefined : questions[shown];
  const waiting = props.busy || state.asking;
  const score = mcqScore(questions.slice(session.start));

  return (
    <McqQuizContext value={actions}>
      {props.children}
      <Dialog
        open={shown !== null}
        onOpenChange={(open) => {
          if (!open) update(() => ({ shown: null }));
        }}
        disablePointerDismissal
      >
        <DialogPopup variant="fullscreen" showCloseButton={false} bottomStickOnMobile={false}>
          <DialogTitle className="sr-only">Study</DialogTitle>
          {/* The note sheet's full screen: a slim strip, clear of the iPad status bar. */}
          <div className="pt-status-bar shrink-0">
            <div className="flex justify-center py-1.5 [-webkit-app-region:no-drag]">
              <div className="flex items-center gap-1 rounded-full border bg-background/95 px-1 py-0.5 shadow-sm">
                <span className="px-3 text-sm tabular-nums" aria-live="polite">
                  Score {score.right}/{score.answered}
                </span>
                <span className="h-4 w-px bg-border" aria-hidden />
                <Button variant="ghost" size="xl" onClick={() => update(() => ({ shown: null }))}>
                  <ShrinkIcon />
                  Exit full screen
                </Button>
              </div>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
            <div className="mx-auto w-full max-w-4xl px-4 py-6">
              {current ? (
                <McqQuestionView
                  key={shown}
                  large
                  mcq={current.mcq}
                  figureWorkspace={props.figureWorkspace}
                  pick={current.pick}
                  open={isOpen(shown!)}
                  onPick={(choice) => answer(shown!, choice)}
                  precedingFigures={current.precedingFigures}
                  renderFigureMarkdown={(text) => (
                    <ChatMarkdown
                      text={text}
                      cwd={props.figureWorkspace?.cwd}
                      threadRef={props.figureWorkspace?.thread}
                      forceMath
                      figureTables
                    />
                  )}
                  renderText={renderText}
                />
              ) : waiting ? (
                <p className="text-center text-lg text-muted-foreground">
                  Writing the next question…
                </p>
              ) : session.afterword ? (
                renderText(session.afterword, false)
              ) : (
                <p className="text-center text-lg text-muted-foreground">No new question yet.</p>
              )}
              {state.error ? (
                <p className="mt-3 text-destructive-foreground">{state.error}</p>
              ) : null}
            </div>
          </div>
          {shown !== null && (current ? current.pick !== null : !waiting) ? (
            <div className="flex shrink-0 justify-center border-t px-4 py-3">
              <div className="flex w-full max-w-2xl flex-col">
                <Button
                  size="xl"
                  // The sent letter already asked for the next one, so Next only turns to it.
                  onClick={() => (current ? update(() => ({ shown: shown + 1 })) : ask())}
                >
                  {current ? "Next" : "Ask for another question"}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogPopup>
      </Dialog>
    </McqQuizContext>
  );
}
