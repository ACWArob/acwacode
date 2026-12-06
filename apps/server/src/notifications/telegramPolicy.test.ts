import { expect, it } from "vite-plus/test";

import { canPing, isQuiet, replyTarget, voiceTarget } from "./telegramPolicy.ts";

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

it("routes replies only from the paired private chat to a known message", () => {
  const messages = new Map([[13, "thread"]]);
  const reply = {
    chat: { id: 42, type: "private" },
    from: { id: 42 },
    reply_to_message: { message_id: 13 },
    text: "Continue",
  };
  expect(replyTarget(42, messages, reply)).toBe("thread");
  expect(replyTarget(71, messages, reply)).toBeUndefined();
  expect(
    replyTarget(42, messages, { ...reply, reply_to_message: { message_id: 12 } }),
  ).toBeUndefined();
});

it("routes voice replies and distinguishes new voice tasks from unknown replies", () => {
  const messages = new Map([[13, "thread"]]);
  const note = {
    chat: { id: 42, type: "private" },
    from: { id: 42 },
    voice: { file_id: "voice-file", duration: 15 },
  };
  expect(voiceTarget(42, messages, note)).toEqual({ type: "new" });
  expect(voiceTarget(42, messages, { ...note, reply_to_message: { message_id: 13 } })).toEqual({
    type: "reply",
    thread: "thread",
  });
  expect(voiceTarget(42, messages, { ...note, reply_to_message: { message_id: 99 } })).toEqual({
    type: "unknown-reply",
  });
  expect(voiceTarget(71, messages, note)).toBeUndefined();
  expect(voiceTarget(42, messages, { chat: note.chat, from: note.from })).toBeUndefined();
});
