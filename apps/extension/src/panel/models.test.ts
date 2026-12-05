import type { ServerConfig } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  browserProblem,
  defaultSelection,
  modelChoices,
  modelGroups,
  pinnedKeys,
  searchModels,
  selectionKey,
  shortList,
  startingSelection,
} from "./models.ts";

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
      ["Local", ["local-agent"]],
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

const named = (instanceId: string, driver: string, models: Array<[string, string]>) => ({
  ...provider(instanceId, driver, []),
  models: models.map(([slug, name]) => ({ slug, name })),
});

const everything = config([
  named("acpRegistry_opencode", "acpRegistry", [
    ["openrouter/nvidia/nemotron-3.5-super-vl:free", "OpenRouter / Nemotron 3.5 Super VL (free)"],
    ["opencode/nemotron-3.5-super-vl-free", "acpRegistry_opencode / Nemotron 3.5 Super VL Free"],
    ["opencode/deepseek-v4.1-flash-free", "acpRegistry_opencode / DeepSeek V4.1 Flash Free"],
    ["openrouter/deepseek/deepseek-v4.1-flash", "OpenRouter / DeepSeek V4.1 Flash"],
    ["groq/openai/gpt-oss-120b", "Groq / GPT OSS 120B"],
  ]),
  provider("localChat", "acpRegistry", ["gemma-basic", "local-agent"]),
  named("codex", "codex", [
    ["gpt-6.2-sol", "GPT-6.2-Sol"],
    ["gpt-6.2-astra", "GPT-6.2-Astra"],
  ]),
  provider("antigravity", "antigravity", ["claude-sonnet-5-5"]),
  provider("claudeAgent", "claudeAgent", [
    "claude-fable-5-2",
    "claude-haiku-5-5",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
  ]),
]);
const choices = modelChoices(everything);
const choiceOf = (instanceId: string, model: string) =>
  choices.find(
    (choice) => choice.key === selectionKey({ instanceId: instanceId as never, model }),
  )!;
const listed = (stars: Record<string, boolean>, chosen = "") =>
  shortList(choices, pinnedKeys(choices, stars), chosen).map((group) => [
    group.label,
    group.choices.map((choice) => choice.label),
  ]);

describe("the model picker", () => {
  it("opens on a short list by provider, with short names", () => {
    expect(listed({})).toEqual([
      ["claudeAgent", ["Claude Sonnet 5.5", "Claude Opus 5.5", "Claude Haiku 5.5"]],
      ["codex", ["Codex GPT-6.2 Sol"]],
      ["Local", ["Local agent (tools)"]],
      ["acpRegistry_opencode", ["DeepSeek V4.1 Flash", "Groq gpt-oss-120b", "Nemotron 3.5 Super"]],
    ]);
  });

  it("badges what is free, local or only chats, and keeps the route apart from the name", () => {
    expect(
      choiceOf("acpRegistry_opencode", "openrouter/deepseek/deepseek-v4.1-flash"),
    ).toMatchObject({ label: "DeepSeek V4.1 Flash", source: "OpenRouter", free: false });
    expect(choiceOf("acpRegistry_opencode", "groq/openai/gpt-oss-120b").free).toBe(true);
    expect(choiceOf("localChat", "gemma-basic")).toMatchObject({ local: true, chatOnly: true });
    expect(choiceOf("codex", "gpt-6.2-astra").label).toBe("GPT-6.2 Astra");
  });

  it("follows the stars, and still shows an unpinned model while it is chosen", () => {
    const opus = choiceOf("claudeAgent", "claude-opus-5-5").key;
    const fable = choiceOf("claudeAgent", "claude-fable-5-2").key;
    const stars = { [opus]: false, [fable]: true };
    expect(listed(stars)[0]).toEqual([
      "claudeAgent",
      ["Claude Sonnet 5.5", "Claude Haiku 5.5", "claude-fable-5-2"],
    ]);
    expect(listed(stars, opus)[0]![1]).toContain("Claude Opus 5.5");
  });

  it("finds any model of any provider, pinned ones first", () => {
    const found = (query: string) =>
      searchModels(choices, pinnedKeys(choices, {}), query).map((choice) => choice.selection.model);
    expect(found("astra")[0]).toBe("gpt-6.2-astra");
    expect(found("openrouter deepseek")).toEqual(["openrouter/deepseek/deepseek-v4.1-flash"]);
    expect(found("deepseek")[0]).toBe("opencode/deepseek-v4.1-flash-free");
  });

  it.each([
    ["the model used last", "codex", "gpt-6.2-astra", false, "gpt-6.2-astra"],
    ["a chat-only one in a chat", "localChat", "gemma-basic", false, "gemma-basic"],
    [
      "Sonnet over a chat-only one for a task",
      "localChat",
      "gemma-basic",
      true,
      "claude-sonnet-5-5",
    ],
    ["Sonnet when the last one is gone", "codex", "gpt-5", false, "claude-sonnet-5-5"],
  ])("starts a composer on %s", (_, instanceId, model, needsBrowser, expected) => {
    expect(
      startingSelection(everything, { instanceId: instanceId as never, model }, needsBrowser)
        ?.model,
    ).toBe(expected);
  });
});
