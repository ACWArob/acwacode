import { expect, it } from "vite-plus/test";

import { minimizableOutput } from "./tokenMinimizer.ts";

const long = "x".repeat(9000);

it("shortens long command output, web pages and whole logs only", () => {
  const bash = minimizableOutput("Bash", { command: "npm test" }, { stdout: long, stderr: "boom" });
  expect(bash?.text.endsWith("boom")).toBe(true);
  expect(bash?.replace("short")).toEqual({ stdout: "short", stderr: "" });
  expect(minimizableOutput("WebFetch", {}, { result: long })).not.toBeNull();
  expect(
    minimizableOutput("Read", { file_path: "/a/run.log" }, { file: { content: long } }),
  ).not.toBeNull();
});

it.each([
  ["short output", "Bash", { command: "ls" }, { stdout: "a" }],
  [
    "a saved output read back",
    "Bash",
    { command: "cat /p/.kotrai/outputs/1.txt" },
    { stdout: long },
  ],
  ["a source file", "Read", { file_path: "/a/main.ts" }, { file: { content: long } }],
  ["part of a log", "Read", { file_path: "/a/run.log", offset: 5 }, { file: { content: long } }],
  ["search matches", "Grep", {}, { content: long }],
])("keeps %s whole", (_, toolName, input, response) => {
  expect(minimizableOutput(toolName, input, response)).toBeNull();
});
