import { expect, it } from "vite-plus/test";

import { answerDue, canPing, finalAnswer, inboundTarget, isQuiet } from "./telegramPolicy.ts";

it.each([
  ["2026-12-07T05:59:00Z", false],
  ["2026-12-07T06:00:00Z", true],
  ["2026-12-07T15:29:00Z", true],
  ["2026-12-07T15:30:00Z", false],
  ["2026-07-07T14:30:00Z", false],
])("applies Denver quiet hours at %s", (instant, quiet) => {
  expect(isQuiet(Date.parse(instant), "23:00", "08:30")).toBe(quiet);
});

it("limits alerts across a rolling hour", () => {
  const sent = [0, 1, 2, 3, 4, 5];
  expect(canPing(sent, 3_599_999, 6)).toBe(false);
  expect(canPing(sent, 3_600_000, 6)).toBe(true);
});

it("routes text and voice from the paired chat to new threads, known threads, or help", () => {
  const messages = new Map([[13, "thread"]]);
  const text = { chat: { id: 42, type: "private" }, from: { id: 42 }, text: "Fix the build" };
  const voice = {
    chat: text.chat,
    from: text.from,
    voice: { file_id: "voice-file", duration: 15 },
  };
  for (const message of [text, voice]) {
    expect(inboundTarget(42, messages, message)).toEqual({ type: "new" });
    expect(
      inboundTarget(42, messages, { ...message, reply_to_message: { message_id: 13 } }),
    ).toEqual({ type: "reply", thread: "thread" });
    expect(
      inboundTarget(42, messages, { ...message, reply_to_message: { message_id: 99 } }),
    ).toEqual({ type: "unknown-reply" });
    expect(inboundTarget(71, messages, message)).toBeUndefined();
  }
  expect(inboundTarget(42, messages, { ...text, text: "/help" })).toEqual({ type: "help" });
  expect(inboundTarget(42, messages, { ...text, text: "/start" })).toEqual({ type: "help" });
  expect(inboundTarget(42, messages, { ...text, text: "  " })).toBeUndefined();
  expect(inboundTarget(42, messages, { chat: text.chat, from: text.from })).toBeUndefined();
  expect(inboundTarget(42, messages, { ...text, chat: { id: 42, type: "group" } })).toBeUndefined();
});

it("owes one answer per completed run of a Telegram-started thread", () => {
  const owned = { since: 100, answeredRunId: null };
  const done = {
    status: "completed",
    activityRunStatus: null,
    latestRunId: "run-1",
    latestRunCompletedAt: 150,
  };
  expect(answerDue(owned, done)).toBe("run-1");
  expect(answerDue(undefined, done)).toBeNull();
  expect(answerDue({ ...owned, answeredRunId: "run-1" }, done)).toBeNull();
  expect(answerDue({ ...owned, answeredRunId: "run-1" }, { ...done, latestRunId: "run-2" })).toBe(
    "run-2",
  );
  expect(answerDue(owned, { ...done, latestRunCompletedAt: 99 })).toBeNull();
  expect(answerDue(owned, { ...done, activityRunStatus: "running" })).toBeNull();
  expect(answerDue(owned, { ...done, status: "failed" })).toBeNull();
});

it("sends the run's last assistant message, trimmed for Telegram", () => {
  const messages = [
    { role: "assistant", runId: "run-1", text: "old" },
    { role: "user", runId: "run-2", text: "question" },
    { role: "assistant", runId: "run-2", text: "thinking out loud" },
    { role: "assistant", runId: "run-2", text: "  Done: build fixed.  " },
  ];
  expect(finalAnswer(messages, "run-2")).toBe("Done: build fixed.");
  expect(finalAnswer(messages, "run-3")).toBeNull();
  const long = finalAnswer([{ role: "assistant", runId: "r", text: "a".repeat(5000) }], "r");
  expect(long?.startsWith("a".repeat(3500) + "…")).toBe(true);
  expect(long?.endsWith("(Open kotrai for the rest.)")).toBe(true);
});
