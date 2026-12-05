import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildAskLocalPrompt } from "./askLocal.logic";
import { resolvePromptProviderRouting } from "./composerModelMentions";

const id = (value: string) => ProviderInstanceId.make(value);
const instance = (instanceId: string, driverKind: string, displayName: string) => ({
  instanceId: id(instanceId),
  driverKind: ProviderDriverKind.make(driverKind),
  displayName,
  enabled: true,
  isAvailable: true,
  status: "ready" as const,
  isDefault: true,
});

describe("buildAskLocalPrompt", () => {
  it("routes to the local model even when the original text addressed another agent", () => {
    const prompt = buildAskLocalPrompt(
      id("localChat"),
      "@claude rewrite this so it sounds like me",
    );
    const routing = resolvePromptProviderRouting({
      prompt,
      instanceEntries: [
        instance("claudeAgent", "claudeAgent", "Claude"),
        instance("localChat", "acpRegistry", "Gemma (local)"),
      ],
      modelOptionsByInstance: new Map([
        [id("claudeAgent"), [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5" }]],
        [id("localChat"), [{ slug: "gemma", name: "Gemma" }]],
      ]),
      currentChannelModelSelection: { instanceId: id("claudeAgent"), model: "claude-opus-5-5" },
    });
    expect(prompt.startsWith("@claude rewrite this so it sounds like me")).toBe(true);
    expect(routing.modelSelection.instanceId).toBe(id("localChat"));
  });
});
