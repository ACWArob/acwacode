import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Button } from "../ui/button";
import type { UpdateStatus } from "./updates.logic";
import { Pressable } from "./UpdatesMotion";
import { type UpdateEntry, useUpdateReply, useUpdatesState } from "./useUpdates";

/** Approvals and questions that cannot be answered from here need the thread itself. */
export function canQuickReply(status: UpdateStatus, pending: PendingThreadRequests) {
  if (pending.approvals.length > 0) return false;
  const question = pending.userInputs[0];
  if (!question) return status !== "Needs you";
  return question.responseCapability === "live" || question.responseCapability === "message";
}

export function UpdateReplyForm({
  entry,
  pending,
  autoFocus = false,
  hold,
  onSent,
}: {
  entry: UpdateEntry;
  pending: PendingThreadRequests;
  autoFocus?: boolean;
  /** Lets the caller send later, so it can be undone; the draft stays until it goes out. */
  hold?: (send: () => ReturnType<ReturnType<typeof useUpdateReply>["startTurn"]>) => void;
  /** Takes the update off the list once its reply is accepted. */
  onSent: () => void;
}) {
  const question = pending.userInputs[0];
  const reply = useUpdatesState((state) => state.rows[entry.key]?.draft ?? "");
  const editRow = useUpdatesState((state) => state.editRow);
  const setReply = (draft: string) => editRow(entry.key, { draft });
  // Answers belong to one question; a replacement starts empty even if it reuses ids.
  const picked = useUpdatesState((state) => state.rows[entry.key]?.picked);
  const answers = picked && picked.requestId === question?.requestId ? picked.values : {};
  const setAnswers = (values: Record<string, string | string[]>) => {
    if (question) editRow(entry.key, { picked: { requestId: question.requestId, values } });
  };
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const commands = useUpdateReply();
  const focusFirst = useStableCallback((form: HTMLFormElement | null) => {
    if (!autoFocus) return;
    // The panel is still opening, so focusing must not scroll to its collapsed position.
    form?.querySelector<HTMLElement>("textarea, input, select")?.focus({ preventScroll: true });
  });

  const send = async () => {
    if (sending) return;
    const deliver = () =>
      question
        ? commands.answer(entry, question.requestId, answers)
        : commands.startTurn(entry, reply.trim());
    if (hold) {
      hold(deliver);
      return;
    }
    setSending(true);
    setError(null);
    const result = await deliver();
    setSending(false);
    if (result._tag === "Failure") {
      setError("Couldn’t send your reply. Try again or open the thread.");
      return;
    }
    setReply("");
    setAnswers({});
    onSent();
  };

  return (
    <form
      ref={focusFirst}
      // Hidden rather than unmounted, so a draft survives an approval arriving mid-reply.
      hidden={!canQuickReply(entry.status, pending)}
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {question ? (
        question.questions.map((item) => (
          <label key={item.id} className="block space-y-1 text-sm">
            <span>{item.question}</span>
            {item.multiSelect || item.allowCustomAnswer === false ? (
              <select
                className="w-full rounded-lg border bg-background px-3 py-2"
                multiple={item.multiSelect}
                required
                value={answers[item.id] ?? (item.multiSelect ? [] : "")}
                onChange={(event) =>
                  setAnswers({
                    ...answers,
                    [item.id]: item.multiSelect
                      ? Array.from(event.target.selectedOptions, (option) => option.value)
                      : event.target.value,
                  })
                }
              >
                {!item.multiSelect && <option value="">Choose an answer</option>}
                {item.options.map((option) => (
                  <option key={option.value ?? option.label} value={option.value ?? option.label}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="w-full rounded-lg border bg-background px-3 py-2"
                list={`update-answer-${entry.key}-${item.id}`}
                required
                value={answers[item.id] ?? ""}
                onChange={(event) => setAnswers({ ...answers, [item.id]: event.target.value })}
              />
            )}
            <datalist id={`update-answer-${entry.key}-${item.id}`}>
              {item.options.map((option) => (
                <option key={option.value ?? option.label} value={option.value ?? option.label}>
                  {option.label}
                </option>
              ))}
            </datalist>
          </label>
        ))
      ) : (
        <textarea
          aria-label="Quick reply"
          placeholder="Quick reply…"
          rows={2}
          className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-base sm:text-sm"
          value={reply}
          onChange={(event) => setReply(event.target.value)}
        />
      )}
      <Pressable>
        <Button type="submit" size="sm" disabled={sending || (!question && !reply.trim())}>
          {sending ? "Sending…" : "Send reply"}
        </Button>
      </Pressable>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
