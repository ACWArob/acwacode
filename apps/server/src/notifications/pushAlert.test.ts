import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { pushAlertFor, telegramAlertFor } from "./pushAlert.ts";

const at = (millis: number) => DateTime.makeUnsafe(millis);
const thread = (extra: object) =>
  ({
    archivedAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pendingGuestMessageCount: 0,
    pendingRuntimeRequest: null,
    settledOverride: null,
    status: "completed",
    activityRunStatus: null,
    latestRunId: "run",
    latestRunCompletedAt: at(5),
    updatedAt: at(9),
    ...extra,
  }) as never;
const request = (kind: string) => ({ id: "req", kind, createdAt: at(7) });

it("alerts when a thread needs the user or failed", () => {
  expect(pushAlertFor(thread({ pendingRuntimeRequest: request("user_input") }), 10)).toEqual({
    key: "request:req",
    title: "Input needed",
    at: 7,
  });
  expect(pushAlertFor(thread({ pendingRuntimeRequest: request("command") }), 10)).toMatchObject({
    title: "Approval needed",
  });
  expect(pushAlertFor(thread({ status: "failed" }), 10)).toEqual({
    key: "failed:run",
    title: "Thread failed",
    at: 5,
  });
});

it.each([
  ["a finished run", {}],
  ["a usage limit", { status: "failed", lastErrorClass: "usage_limit" }],
  ["a settled failure", { status: "failed", settledOverride: "settled" }],
  ["a failure being retried", { status: "failed", activityRunStatus: "running" }],
  ["an archived thread", { status: "failed", archivedAt: at(1) }],
  ["a sign-in refresh", { pendingRuntimeRequest: request("auth_refresh") }],
  [
    "a snoozed question",
    { pendingRuntimeRequest: request("user_input"), snoozedUntil: at(99), snoozedAt: at(8) },
  ],
])("stays quiet for %s", (_, extra) => {
  expect(pushAlertFor(thread(extra), 10)).toBeNull();
});

it("sends attention to Telegram and makes run results opt-in", () => {
  expect(
    telegramAlertFor(thread({ pendingRuntimeRequest: request("user_input") }), 10, false)?.title,
  ).toBe("Input needed");
  expect(
    telegramAlertFor(thread({ settledOverride: "active", unsettledAt: at(6) }), 10, false)?.title,
  ).toBe("Needs Adam");
  expect(telegramAlertFor(thread({ status: "failed" }), 10, false)).toBeNull();
  expect(telegramAlertFor(thread({ status: "failed" }), 10, true)?.title).toBe("Thread failed");
  expect(telegramAlertFor(thread({}), 10, false)).toBeNull();
  expect(telegramAlertFor(thread({}), 10, true)?.title).toBe("Thread finished");
});
