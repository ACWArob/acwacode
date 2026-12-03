import { expect, it } from "vite-plus/test";
import {
  applyLoggedVerdicts,
  groupByProject,
  headlineAndPreview,
  isFinishedUpdate,
  markUpdatesSeen,
  migrateUpdatesView,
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

it("splits a message into a plain headline and the lines after it", () => {
  const split = (text: string) => headlineAndPreview(text);
  expect(split("**Checks passed.** Review the changes when ready.")).toEqual({
    headline: "Checks passed.",
    preview: "Review the changes when ready.",
  });
  expect(split("# Waiting for review\nSecond line").headline).toBe(
    "Waiting for review Second line",
  );
  // A one-word section heading is not a headline.
  expect(split("## Done\n\n- I added `note_sheet` to [the list](x.md). Tests pass.")).toEqual({
    headline: "I added note_sheet to the list.",
    preview: "Tests pass.",
  });
  expect(split("```\nlog\n```\nIt works.")).toEqual({ headline: "It works.", preview: "" });
  expect(split("## Done").headline).toBe("Done");
  expect(split("```ts\nsum(1, 2);\n```")).toEqual({ headline: "Code or a table.", preview: "" });
  // Underscores and stars that are part of a name or a glob are not emphasis.
  expect(split("Renamed `__init__.py` and src/**/*.ts, *really*.").headline).toBe(
    "Renamed __init__.py and src/**/*.ts, really.",
  );
  expect(split("All passed:\n\n| Step | Result |\n|---|---|\n| Test | ok |")).toEqual({
    headline: "All passed:",
    preview: "",
  });
});

it("groups updates by project, keeping the newest project first", () => {
  const entry = (key: string, projectId: string) => ({
    key,
    thread: { environmentId: "e", projectId },
  });
  expect(
    groupByProject([entry("1", "b"), entry("2", "a"), entry("3", "b")]).map((group) => [
      group.projectId,
      group.entries.map((item) => item.key),
    ]),
  ).toEqual([
    ["b", ["1", "3"]],
    ["a", ["2"]],
  ]);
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

it("opens on Cards, including over a saved Feed default, and keeps a chosen Inbox", () => {
  expect(migrateUpdatesView("feed")).toBe("cards");
  expect(migrateUpdatesView(undefined)).toBe("cards");
  expect(migrateUpdatesView("inbox")).toBe("inbox");
});
