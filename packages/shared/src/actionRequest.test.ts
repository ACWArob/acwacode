import { describe, expect, it } from "vite-plus/test";

import { isActionRequest } from "./actionRequest.ts";
import { sharedPageBlock } from "./sharedPage.ts";

const page = sharedPageBlock(
  { url: "https://example.com/", title: "Docs", selection: "", text: "Install\nRun the tests" },
  "ab12",
);

describe("isActionRequest", () => {
  it.each([
    // The messages that reached a model with no tools.
    "get this skill for anything claude and codex related pls  https://github.com/guillaumemeyer/watermarks-remover",
    "ok do it",
    "continue",
    "go ahead",
    "yes, do that please",
    "install the watermarks skill",
    "can you clone the repo",
    "please run the tests",
    "now edit config.json so the port is 4000",
    "delete the old build folder",
    "I need you to set up the project",
    "https://example.com/setup",
    "yes please",
    "Please do.",
    "alright do it",
    "sounds good, do it",
    "go ahead and do it. thanks",
    "ok can you do it",
    "try it",
    "help me install this skill",
    "npm install",
    "git pull",
    "start the dev server",
  ])("needs tools: %s", (text) => {
    expect(isActionRequest(text)).toBe(true);
  });

  it.each([
    "what is a watermark?",
    `what is this page about?\n\n${page}`,
    "how do I install python?",
    "why does git clone fail with this error?",
    "thanks",
    "yes",
    "git is confusing me",
    "how do I do it?",
    "hi",
    "write a haiku about rain",
    "make this sentence shorter: the cat sat on the mat",
    "explain what a script is",
    `summarize this article: ${"Readers can install it from https://example.com today. ".repeat(12)}`,
  ])("is a question or a summary: %s", (text) => {
    expect(isActionRequest(text)).toBe(false);
  });
});
