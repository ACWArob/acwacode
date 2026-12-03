import { expect, it } from "vite-plus/test";
import {
  applyLoggedVerdicts,
  firstUpdateSentence,
  isFinishedUpdate,
  markUpdatesSeen,
  orderUpdates,
  setUpdateSeen,
  undoUpdatesSeen,
  threadUpdate,
} from "./updates.logic";

it("orders unseen updates by urgency and recency, and can restore a dismissed update", () => {
  const entries = [
    { key: "running", status: "Running", at: 50 },
    { key: "older", status: "Done", at: 10 },
    { key: "done", status: "Done", at: 20 },
    { key: "failed", status: "Failed", at: 15 },
    { key: "input", status: "Needs you", at: 5 },
  ] as const;
  const keys = (seen: Record<string, number>) =>
    orderUpdates(entries, seen).map((entry) => entry.key);
  expect(keys({})).toEqual(["input", "failed", "done", "older", "running"]);
  const seen = setUpdateSeen({}, entries[4]);
  expect(keys(seen)).toEqual(["failed", "done", "older", "running"]);
  expect(orderUpdates([{ ...entries[4], at: 6 }], seen)).toHaveLength(1);
  expect(keys(setUpdateSeen(seen, { key: "input", at: undefined }))).toEqual(keys({}));
});

it("marks every finished update seen at once, and undoes them together", () => {
  const entries = [
    { key: "done", status: "Done", at: 20 },
    { key: "logged", status: "Logged", at: 10 },
    { key: "failed", status: "Failed", at: 15 },
    { key: "running", status: "Running", at: 5 },
  ] as const;
  const before = { done: 3 };
  const marked = markUpdatesSeen(before, entries.filter(isFinishedUpdate));
  expect(orderUpdates(entries, marked.seen).map((entry) => entry.key)).toEqual([
    "failed",
    "running",
  ]);
  expect(undoUpdatesSeen(marked.seen, marked.undo)).toEqual(before);
});

it("uses the first readable sentence when the local summary is unavailable", () => {
  expect(firstUpdateSentence("**Checks passed.** Review the changes when ready.")).toBe(
    "Checks passed.",
  );
  expect(firstUpdateSentence("# Waiting for review\nSecond line")).toBe("Waiting for review");
});

const ended = (status: string, extra = {}) =>
  threadUpdate(
    {
      id: "t",
      environmentId: "e",
      updatedAt: "2026-12-02T00:00:00.000Z",
      latestRun: { runId: "r", status },
      runtime: null,
      ...extra,
    } as never,
    {},
  )[0]?.status;

it("logs runs that produced no result", () => {
  expect(ended("completed")).toBe("Done");
  expect(ended("interrupted")).toBe("Logged");
  expect(ended("failed")).toBe("Failed");
  expect(ended("failed", { limitRecovery: { runId: "r" } })).toBe("Logged");
  expect(ended("failed", { runtime: { status: "failed", lastErrorClass: "usage_limit" } })).toBe(
    "Logged",
  );
});

it("moves a judged non-result below running work", () => {
  const entries = [
    { key: "a", status: "Done", at: 9 },
    { key: "b", status: "Running", at: 1 },
  ] as const;
  expect(
    orderUpdates(applyLoggedVerdicts(entries, new Set(["a", "b"])), {}).map((e) => [
      e.key,
      e.status,
    ]),
  ).toEqual([
    ["b", "Running"],
    ["a", "Logged"],
  ]);
});
