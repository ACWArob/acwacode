import type { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { controllerRows, controllerTargets } from "./controllerDispatch.logic";

const mention = (instanceId: string, model: string, switchedByMention = true) => ({
  modelSelection: { instanceId: instanceId as ProviderInstanceId, model },
  switchedByMention,
  matchedHandle: null,
  matchedModelLabel: null,
  matchedTargetLabel: null,
});

describe("controller dispatch", () => {
  it("only splits a message that addresses two or more models", () => {
    expect(controllerTargets([mention("codex", "sol")])).toEqual([]);
    expect(controllerTargets([mention("codex", "sol"), mention("claude", "opus", false)])).toEqual(
      [],
    );
    expect(
      controllerTargets([mention("claude", "opus"), mention("claude", "sonnet")]).map(
        (target) => target.id,
      ),
    ).toEqual(["claude/opus", "claude/sonnet"]);
  });

  it("needs a task for every addressed model", () => {
    const targets = controllerTargets([mention("codex", "sol"), mention("claude", "opus")]);
    expect(controllerRows(targets, [{ targetId: "codex/sol", task: "Fix." }])).toBeNull();
    expect(
      controllerRows(targets, [
        { targetId: "claude/opus", task: "Explain." },
        { targetId: "codex/sol", task: "Fix." },
      ])?.map((row) => row.task),
    ).toEqual(["Fix.", "Explain."]);
  });
});
