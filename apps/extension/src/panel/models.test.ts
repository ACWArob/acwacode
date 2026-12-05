import type { ServerConfig } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { browserProblem, defaultSelection, modelGroups } from "./models.ts";

const provider = (instanceId: string, driver: string, models: Array<string>) => ({
  instanceId,
  driver,
  displayName: instanceId,
  enabled: true,
  installed: true,
  status: "ready",
  models: models.map((slug) => ({ slug, name: slug })),
});

const local = provider("localChat", "acpRegistry", ["gemma-basic", "qwen-deep", "local-agent"]);
const claude = provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"]);

const config = (providers: Array<unknown>, model = "gemma-basic") =>
  ({
    providers,
    settings: { defaultModelSelection: { instanceId: "localChat", model } },
  }) as unknown as ServerConfig;

describe("the panel's agents", () => {
  it("defaults to Claude Sonnet even when kotrai's default only chats", () => {
    expect(defaultSelection(config([local, claude]))).toEqual({
      instanceId: "claudeAgent",
      model: "claude-sonnet-5-5",
    });
  });

  it("passes over a Claude that is signed out", () => {
    const signedOut = { ...claude, auth: { status: "unauthenticated" } };
    expect(defaultSelection(config([signedOut, local]))?.model).toBe("local-agent");
  });

  it("never falls back to a chat-only model", () => {
    expect(defaultSelection(config([local]))?.model).toBe("local-agent");
    expect(defaultSelection(config([provider("localChat", "acpRegistry", ["qwen-deep"])]))).toBe(
      null,
    );
  });

  it("groups models by provider and sets the chat-only ones apart", () => {
    expect(
      modelGroups(config([local, claude])).map((group) => [
        group.label,
        group.choices.map((choice) => choice.selection.model),
      ]),
    ).toEqual([
      ["claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"]],
      ["localChat", ["local-agent"]],
      ["Chat only, no browser control", ["gemma-basic", "qwen-deep"]],
    ]);
  });

  it.each([
    ["gemma-basic", true],
    ["gemma-assisted", true],
    ["qwen-deep", true],
    ["basic:llama", true],
    ["local-agent", false],
    ["claude-sonnet-5-5", false],
  ])("lets %s run a task or lane only if it can act", (model, blocked) => {
    expect(browserProblem({ instanceId: "x" as never, model }) !== null).toBe(blocked);
  });
});
