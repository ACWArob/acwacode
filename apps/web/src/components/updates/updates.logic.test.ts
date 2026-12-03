import { expect, it } from "vite-plus/test";
import { orderUpdates, setUpdateSeen } from "./updates.logic";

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
