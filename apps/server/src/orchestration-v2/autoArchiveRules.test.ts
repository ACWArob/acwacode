import { expect, it } from "vite-plus/test";
import { shouldAutoArchive } from "./autoArchiveRules.ts";

it("archives only finished tiny chats after a day or cross-project originals, with safeguards", () => {
  const facts = {
    moved: false,
    turns: 2,
    finished: true,
    idleMs: 86_400_000,
    blocked: false,
  };
  expect(shouldAutoArchive(facts)).toBe(true);
  expect(shouldAutoArchive({ ...facts, idleMs: facts.idleMs - 1 })).toBe(false);
  expect(shouldAutoArchive({ ...facts, turns: 3 })).toBe(false);
  expect(shouldAutoArchive({ ...facts, finished: false })).toBe(false);
  expect(shouldAutoArchive({ ...facts, moved: true, turns: 10, idleMs: 0 })).toBe(true);
  expect(shouldAutoArchive({ ...facts, moved: true, blocked: true })).toBe(false);
});
