import { expect, it } from "vite-plus/test";
import { contextText, shareCurrent } from "./context.ts";

it("uses the panel default only when the message has no override", () => {
  expect(shareCurrent(true, false)).toBe(false);
  expect(shareCurrent(false, true)).toBe(true);
  expect(shareCurrent(false, undefined)).toBe(false);
  expect(shareCurrent(true, undefined)).toBe(true);
});

it("includes only the text represented by the supplied chips", () => {
  const chip = { id: "one", label: "Selection", text: "selected words" };
  expect(contextText([chip])).toContain("selected words");
  expect(contextText([])).toBe("");
});
