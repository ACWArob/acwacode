import { describe, expect, it } from "vite-plus/test";

import { addPrefill, pagePrefill } from "./prefill.ts";

describe("send page or selection to agent", () => {
  it("adds the URL under what is already typed", () => {
    expect(addPrefill("Summarize this ", pagePrefill("https://example.com/a", undefined))).toBe(
      "Summarize this\n\nPage: https://example.com/a",
    );
  });

  it("quotes the selection and bounds a huge one", () => {
    expect(pagePrefill("https://example.com/", " one\ntwo ")).toBe(
      "\n\nPage: https://example.com/\nSelected text:\n> one\n> two",
    );
    expect(pagePrefill("https://example.com/", "x".repeat(10_000)).length).toBeLessThan(6_100);
  });
});
