import { describe, expect, it } from "vite-plus/test";

import {
  formatTokenCount,
  LONG_CHAT_SUMMARY_PROMPT,
  type LongChatDismissal,
  type LongChatNotice,
  resolveLongChatNotice,
} from "./longChatNotice.logic";

const message = (id: string, role: "user" | "assistant", text: string, streaming = false) => ({
  id,
  role,
  text,
  streaming,
});
const asked = [
  message("u1", "user", "fix the parser"),
  message("u2", "user", LONG_CHAT_SUMMARY_PROMPT),
];

describe("resolveLongChatNotice", () => {
  it.each<
    [
      string,
      number | null,
      LongChatDismissal | null,
      ReturnType<typeof message>[],
      LongChatNotice | null,
    ]
  >([
    ["nothing under the threshold", 299_999, null, [], null],
    ["nothing without usage", null, null, [], null],
    ["the nudge at the threshold", 300_000, null, [], { kind: "long", tokens: 300_000 }],
    ["nothing after a dismissal", 450_000, { tokens: 310_000, summaryMessageId: null }, [], null],
    [
      "the nudge again 200k after a dismissal",
      510_000,
      { tokens: 310_000, summaryMessageId: null },
      [],
      { kind: "long", tokens: 510_000 },
    ],
    ["nothing while the summary is being written", 400_000, null, asked, null],
    [
      "nothing while the summary reply streams",
      400_000,
      null,
      [...asked, message("a1", "assistant", "Goals: …", true)],
      null,
    ],
    [
      "the new-chat offer once the summary is in, even under the threshold",
      120_000,
      { tokens: 110_000, summaryMessageId: null },
      [...asked, message("a1", "assistant", "  Goals: ship it.  ")],
      { kind: "summary", messageId: "a1", text: "Goals: ship it." },
    ],
    [
      "the nudge, not the offer, once that summary was dismissed",
      600_000,
      { tokens: 350_000, summaryMessageId: "a1" },
      [...asked, message("a1", "assistant", "Goals: ship it.")],
      { kind: "long", tokens: 600_000 },
    ],
    [
      "the nudge once the chat moved on past the summary",
      350_000,
      null,
      [...asked, message("a1", "assistant", "Goals"), message("u3", "user", "carry on")],
      { kind: "long", tokens: 350_000 },
    ],
  ])("%s", (_name, usedTokens, dismissal, messages, expected) => {
    expect(resolveLongChatNotice({ usedTokens, dismissal, messages })).toEqual(expected);
  });

  it.each([
    [589_152, "589k"],
    [300_000, "300k"],
    [1_249_600, "1250k"],
  ])("formats %d as %s", (tokens, label) => {
    expect(formatTokenCount(tokens)).toBe(label);
  });
});
