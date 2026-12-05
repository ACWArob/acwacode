import { describe, expect, it } from "vite-plus/test";

import {
  handoffTask,
  proposedSteps,
  readHandoffPhrase,
  splitHandoffHint,
  withHandoffHint,
} from "./localHandoff.ts";

describe("local hand-off", () => {
  it.each([
    "let open weight do that",
    "Let the open-weights model do that.",
    "give that to the local model",
    "gemma do this",
    "ok, qwen, please run these",
    "hand it off to the local agent",
  ])("hands off on %s", (text) => {
    expect(readHandoffPhrase(text).type).toBe("yes");
  });

  it.each([
    ["don't let gemma do that", "no"],
    ["how fast is the parser?", "no"],
    ["how does gemma do this?", "maybe"],
    ["could the local model manage the renames?", "maybe"],
  ])("reads %s as %s", (text, type) => {
    expect(readHandoffPhrase(text).type).toBe(type);
  });

  const proposal = "Here is the plan:\n1. Rename the file\n```sh\nmv a b\n```\nShall I?";

  it("takes 'that' to be the steps the agent just proposed", () => {
    expect(proposedSteps(proposal)).toBe("1. Rename the file\n```sh\nmv a b\n```");
    expect(
      handoffTask({ pronoun: "that", rest: "skip the tests", lastAgentMessage: proposal }),
    ).toBe("1. Rename the file\n```sh\nmv a b\n```\n\nAlso from the user: skip the tests");
  });

  it("takes the user's own words after 'this', or when nothing was proposed", () => {
    const phrase = readHandoffPhrase("gemma do this: list the large files");
    expect(phrase).toEqual({ type: "yes", pronoun: "this", rest: "list the large files" });
    expect(
      handoffTask({ pronoun: "this", rest: "list the large files", lastAgentMessage: proposal }),
    ).toBe("list the large files");
    expect(handoffTask({ pronoun: "that", rest: "", lastAgentMessage: null })).toBeNull();
  });

  it("separates the user's words from the hint", () => {
    expect(splitHandoffHint(withHandoffHint("let gemma do that", "ls"))).toEqual({
      text: "let gemma do that",
      sent: true,
    });
  });
});
