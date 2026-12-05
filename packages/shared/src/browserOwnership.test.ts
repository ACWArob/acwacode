import { describe, expect, it } from "vite-plus/test";

import { ownerOfUrl, ownershipProblems } from "./browserOwnership.ts";

const lanes = [
  { lane: "Shop", owns: ["example.com"] },
  { lane: "Form A", owns: ["localhost:8123/form-a"] },
];

describe("ownerOfUrl", () => {
  it.each([
    ["https://example.com/", "Shop"],
    ["https://www.example.com/cart", "Shop"],
    ["https://API.Example.com./x", "Shop"],
    ["https://example.com:444/", "Shop"],
    ["http://127.0.0.1:8123/form-a?x=1", "Form A"],
    ["http://localhost:8123/Form%2DA/step", "Form A"],
    ["http://localhost:8123/x/../form-a", "Form A"],
    ["http://localhost:8123/form-ab", null],
    ["http://localhost:8123/form-b", null],
    ["http://localhost:9000/form-a", null],
    ["https://notexample.com/", null],
    ["https://example.com.evil.test/", null],
    ["https://evil.test/?next=https://example.com", null],
    ["chrome://settings", null],
  ])("%s -> %s", (url, lane) => {
    expect(ownerOfUrl(url, lanes)?.lane ?? null).toBe(lane);
  });
});

describe("ownershipProblems", () => {
  const problems = (left: string, right: string) =>
    ownershipProblems([
      { lane: "A", owns: [left] },
      { lane: "B", owns: [right] },
    ]).length;

  it.each([
    ["example.com", "example.com"],
    ["example.com", "https://www.example.com/"],
    ["example.com", "docs.example.com"],
    ["example.com", "example.com/forms"],
    ["example.com/forms", "example.com/forms/new"],
    ["localhost:8123", "127.0.0.1"],
  ])("flags %s with %s", (left, right) => {
    expect(problems(left, right)).toBe(1);
  });

  it.each([
    ["example.com", "example.org"],
    ["localhost:8123", "localhost:8124"],
    ["localhost:8123/form-a", "localhost:8123/form-b"],
    ["a.example.com", "b.example.com"],
  ])("allows %s beside %s", (left, right) => {
    expect(problems(left, right)).toBe(0);
  });

  it("flags an entry that names no site, and lets one lane repeat its own", () => {
    expect(ownershipProblems([{ lane: "A", owns: ["my bank"] }])).toHaveLength(1);
    expect(ownershipProblems([{ lane: "A", owns: ["a.com", "a.com/x"] }])).toEqual([]);
  });
});
