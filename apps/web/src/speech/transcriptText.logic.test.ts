import { describe, expect, it } from "vite-plus/test";

import { polishTranscript } from "./transcriptText.logic";

describe("polishTranscript", () => {
  it.each([
    ["First point. New line. Second point.", "First point.\nSecond point."],
    ["Hello, new line, world.", "Hello\nWorld."],
    ["Intro. New paragraph. body text", "Intro.\n\nBody text"],
    ["Draw a new line through the origin.", "Draw a new line through the origin."],
    ["Wait , what ?", "Wait, what?"],
    ["Open the .ts file", "Open the .ts file"],
    ["we need to we need to refactor this", "we need to refactor this"],
    ["the the derivative", "the derivative"],
    ["I know that that is true.", "I know that that is true."],
    ["No no no.", "No no no."],
    ["Done. Done.", "Done. Done."],
    ["so i think i'm right, i.e. it works", "so I think I'm right, i.e. it works"],
    ["it works. then we ship. e.g. now", "it works. Then we ship. E.g. now"],
    ["  spaced    out  ", "spaced out"],
  ])("%j", (input, expected) => {
    expect(polishTranscript(input, "en")).toBe(expected);
  });

  it("leaves casing alone outside English", () => {
    expect(polishTranscript("vedo i ragazzi. poi parto", "it")).toBe("vedo i ragazzi. poi parto");
  });
});
