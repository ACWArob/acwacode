import { describe, expect, it } from "vite-plus/test";

import { deriveMcqSession, mcqScore, parseMcq } from "./mcq.logic";

const block = (q: string, answer = 1) =>
  `Here:\n\n\`\`\`mcq\n{"q":"${q}","choices":["one","two"],"answer":${answer},"why":"because"}\n\`\`\``;
const user = (text: string) => ({ item: { type: "user_message", text } });
const agent = (text: string) => ({ item: { type: "assistant_message", text } });

describe("parseMcq", () => {
  it.each([
    "not json",
    '{"q":"x","choices":["only"],"answer":0}',
    '{"q":"x","choices":["a","b"],"answer":2}',
    '{"choices":["a","b"],"answer":0}',
  ])("rejects %s", (source) => {
    expect(parseMcq(source)).toBeNull();
  });
});

describe("deriveMcqSession", () => {
  it("pairs each question with the letter that answered it and scores the latest quiz", () => {
    const session = deriveMcqSession([
      user("quiz me on cells"),
      agent(block("old")),
      user("b"),
      user("Quiz me on torque"),
      agent(block("first")),
      user("what does torque mean?"),
      agent("A turning force."),
      user("(B)"),
      agent(block("second", 0)),
      user("B."),
      agent(block("third")),
    ]);
    expect(session.questions.map((question) => question.pick)).toEqual([1, 1, 1, null]);
    expect(mcqScore(session.questions.slice(session.start))).toEqual({ right: 1, answered: 2 });
  });

  it("keeps the closing words, and ignores a letter no choice has", () => {
    const open = deriveMcqSession([agent(block("first")), user("F")]);
    expect(open.questions[0]!.pick).toBeNull();
    expect(open.afterword).toBe("");

    const done = deriveMcqSession([agent(block("first")), user("A"), agent("Done: 0/1.")]);
    expect(done.afterword).toBe("Done: 0/1.");
  });
});
