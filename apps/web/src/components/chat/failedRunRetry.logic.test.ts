import {
  MessageId,
  type ModelSelection,
  type OrchestrationV2RunStatus,
  ProviderInstanceId,
  RunId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveFailedRunRetry } from "./failedRunRetry.logic";

const opus: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-5",
};
const flash: ModelSelection = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-3.8-flash",
};
const argon: ModelSelection = { ...flash, model: "gemini-4-argon" };

const run = (
  ordinal: number,
  modelSelection: ModelSelection,
  status: OrchestrationV2RunStatus,
) => ({
  id: RunId.make(`run-${ordinal}`),
  ordinal,
  modelSelection,
  status,
  userMessageId: MessageId.make(`message-${ordinal}`),
});

describe("resolveFailedRunRetry", () => {
  it.each<[string, ReturnType<typeof run>[], ModelSelection | null, ModelSelection | null]>([
    [
      "the last agent that worked",
      [run(1, flash, "completed"), run(2, argon, "failed")],
      opus,
      flash,
    ],
    [
      "the general route when no agent worked",
      [run(1, argon, "failed"), run(2, argon, "failed")],
      opus,
      opus,
    ],
    [
      "skips an agent whose model worked before but fails now",
      [run(1, opus, "completed"), run(2, argon, "completed"), run(3, argon, "failed")],
      flash,
      opus,
    ],
    [
      "nothing when the latest run did not fail",
      [run(1, argon, "failed"), run(2, opus, "completed")],
      opus,
      null,
    ],
    [
      "nothing when the failed run is the general route's own agent",
      [run(1, opus, "failed")],
      opus,
      null,
    ],
    ["nothing with nowhere to send it", [run(1, argon, "failed")], null, null],
    ["nothing in a thread without runs", [], opus, null],
  ])("%s", (_name, runs, general, expected) => {
    const retry = resolveFailedRunRetry(runs, general);
    expect(retry?.selection ?? null).toEqual(expected);
    if (retry) expect(retry.runId).toBe(runs.at(-1)!.id);
  });
});
