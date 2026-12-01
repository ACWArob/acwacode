import { describe, expect, it } from "vite-plus/test";

import { matchVoiceCommand, VOICE_COMMANDS, type VoiceCommand } from "./voiceCommands.logic";

describe("matchVoiceCommand", () => {
  it.each<[string, VoiceCommand]>([
    ["Send.", { kind: "send" }],
    ["Send it, please!", { kind: "send" }],
    ["Okay, send it.", { kind: "send" }],
    ["Scratch that.", { kind: "clear" }],
    ["clear", { kind: "clear" }],
    ["Start study mode.", { kind: "open-notes" }],
    ["Open notes", { kind: "open-notes" }],
    ["Close notes.", { kind: "close-notes" }],
    ["Next page.", { kind: "sheet", command: "next-page" }],
    ["Page back", { kind: "sheet", command: "previous-page" }],
    ["Previous page.", { kind: "sheet", command: "previous-page" }],
    ["New page!", { kind: "sheet", command: "new-page" }],
    ["Undo.", { kind: "sheet", command: "undo" }],
    ["Redo", { kind: "sheet", command: "redo" }],
    ["Ask about this page?", { kind: "sheet", command: "ask-about-page" }],
    ["Save PDF.", { kind: "sheet", command: "save-pdf" }],
    ["Example.", { kind: "message", text: "Give me an example question." }],
    ["Give me an example question.", { kind: "message", text: "Give me an example question." }],
    ["Work this out.", { kind: "message", text: "Work it out on a new page." }],
    ["Show me the solution.", { kind: "message", text: "Work it out on a new page." }],
    ["What’s the answer?", { kind: "message", text: "Tell me just the final answer." }],
    ["Just the answer.", { kind: "message", text: "Tell me just the final answer." }],
    ["I'm stuck.", { kind: "message", text: "I'm stuck. Help me with the next step." }],
    ["Help me!", { kind: "message", text: "I'm stuck. Help me with the next step." }],
    ["Another hint, please.", { kind: "message", text: "Give me a hint." }],
    ["My turn.", { kind: "message", text: "Give me a similar problem to try myself." }],
    ["Easier.", { kind: "message", text: "Make it easier." }],
    ["Harder", { kind: "message", text: "Make it harder." }],
    ["Check my work.", { kind: "message", text: "Check my work." }],
  ])("%s", (transcript, command) => {
    expect(matchVoiceCommand(transcript)?.command).toEqual(command);
  });

  it.each([
    "Can you send it to the team after lunch?",
    "Please clear the cache before running the tests.",
    "Draw a new page break here",
    "I need help with the derivative of x squared.",
    "The next page has the proof.",
    "undo the last commit and push",
    "",
    "   ",
  ])("leaves dictation alone: %j", (transcript) => {
    expect(matchVoiceCommand(transcript)).toBeNull();
  });

  it("gives every phrase exactly one command", () => {
    const phrases = VOICE_COMMANDS.flatMap((entry) => entry.phrases);
    expect(new Set(phrases).size).toBe(phrases.length);
  });
});
