// @effect-diagnostics nodeBuiltinImport:off -- Writes a throwaway OpenCode config.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it as effectIt } from "@effect/vitest";
import type { AcpAdapterV2Flavor } from "@t3tools/provider-acp/server/adapter";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import {
  extractOpenCodeElicitationForm,
  openCodeModeForModel,
  readOpenCodeConfigModels,
  withBrowserAgent,
} from "./opencodeAcp.ts";
import { normalizeAcpRegistryLiveConfiguration } from "./probe.ts";

type ElicitationRequest = Parameters<NonNullable<AcpAdapterV2Flavor["extractElicitationForm"]>>[0];

const request = (properties: Record<string, unknown>): ElicitationRequest =>
  ({
    mode: "form",
    sessionId: "session-id",
    message: "Questions",
    requestedSchema: { type: "object", properties },
  }) as ElicitationRequest;

const colorQuestion = {
  type: "string",
  title: "Color preference",
  description: "Which color do you prefer?",
  oneOf: [
    { const: "red", title: "Red", description: "Choose the color red" },
    { const: "blue", title: "Blue" },
  ],
  default: "red",
};
const colorCompanion = {
  type: "string",
  title: "Color preference (other)",
  description: "Type your own answer",
  minLength: 1,
};
const multiColorQuestion = {
  type: "array",
  title: "Colors",
  description: "Which colors?",
  items: {
    anyOf: [
      { const: "red", title: "Red" },
      { const: "blue", title: "Blue" },
    ],
  },
};
const multiColorCompanion = { type: "string", description: "Add your own answer" };
const attachment = '\n\nAttached image "shot.png": "/tmp/shot.png"';

describe("OpenCode ACP question form", () => {
  it("folds the custom-answer companion into its question", () => {
    const form = extractOpenCodeElicitationForm(
      request({
        q0: colorQuestion,
        q0_custom: colorCompanion,
        q1: { type: "string", title: "Notes", description: "Anything else?" },
      }),
    );

    expect(form?.questions).toEqual([
      {
        id: "q0",
        header: "Color preference",
        question: "Which color do you prefer?",
        options: [
          { label: "Red", description: "Choose the color red", value: "red" },
          { label: "Blue", description: "Blue", value: "blue" },
        ],
        allowCustomAnswer: true,
      },
      {
        id: "q1",
        header: "Notes",
        question: "Anything else?",
        options: [],
        allowCustomAnswer: true,
      },
    ]);
    expect(form?.respond({ q0: "blue", q1: "Later" })).toEqual({
      action: "accept",
      content: { q0: "blue", q1: "Later" },
    });
  });

  it("prefers an option value over an earlier option label", () => {
    const form = extractOpenCodeElicitationForm(
      request({
        q0: {
          ...colorQuestion,
          oneOf: [
            { const: "a", title: "b" },
            { const: "b", title: "B" },
          ],
        },
        q0_custom: colorCompanion,
      }),
    );

    expect(form?.respond({ q0: "b" })).toEqual({ action: "accept", content: { q0: "b" } });
  });

  it("sends a free-form answer to the companion field", () => {
    const form = extractOpenCodeElicitationForm(
      request({ q0: colorQuestion, q0_custom: colorCompanion }),
    );

    expect(form?.respond({ q0: "green" })).toEqual({
      action: "accept",
      content: { q0_custom: "green" },
    });
  });

  it("keeps attachment text with the selected option", () => {
    const form = extractOpenCodeElicitationForm(
      request({ q0: colorQuestion, q0_custom: colorCompanion }),
    );

    expect(form?.respond({ q0: `blue${attachment}` })).toEqual({
      action: "accept",
      content: { q0: "blue", q0_custom: `Blue${attachment}` },
    });
  });

  it("cancels empty or multi-value answers to a single-select question", () => {
    const form = extractOpenCodeElicitationForm(
      request({ q0: colorQuestion, q0_custom: colorCompanion }),
    );

    expect(form?.respond({})).toEqual({ action: "cancel" });
    expect(form?.respond({ q0: "  " })).toEqual({ action: "cancel" });
    expect(form?.respond({ q0: ["red", "blue"] })).toEqual({ action: "cancel" });
  });

  it.each([
    ["a text-only form", { q0: { type: "string", title: "Name", description: "Who?" } }],
    ["an unrelated field", { q0: colorQuestion, q0_custom: colorCompanion, extra: {} }],
    ["a multi-select choice", { q0: multiColorQuestion, q0_custom: multiColorCompanion }],
    ["an orphan companion", { q0_custom: colorCompanion }],
    ["an enum choice", { q0: colorQuestion, q1: { type: "string", title: "Size", enum: ["S"] } }],
    [
      "a choice without a title",
      { q0: colorQuestion, q1: { ...colorQuestion, oneOf: [{ const: "red" }] } },
    ],
  ])("leaves %s to the generic mapping", (_, properties) => {
    expect(extractOpenCodeElicitationForm(request(properties))).toBeUndefined();
  });
});

describe("OpenCode config models", () => {
  effectIt.effect(
    "leads the picker with them, Nemotron and DeepSeek first, even past the model cap",
    () =>
      Effect.gen(function* () {
        const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "opencode-config-"));
        NodeFS.mkdirSync(NodePath.join(home, ".config", "opencode"), { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(home, ".config", "opencode", "opencode.json"),
          `{
          // comments are allowed
          "model": "opencode/deepseek-free",
          "small_model": "openrouter/qwen/flash",
          "provider": { "openrouter": { "models": { "qwen/flash": {}, "nvidia/nemotron:free": {} } } },
        }`,
        );
        const pinned = yield* readOpenCodeConfigModels({ HOME: home });
        NodeFS.rmSync(home, { recursive: true, force: true });
        expect(pinned).toEqual([
          "openrouter/nvidia/nemotron:free",
          "opencode/deepseek-free",
          "openrouter/qwen/flash",
        ]);
        const advertised = [
          ...Array.from({ length: 300 }, (_, index) => `groq/model-${index}`),
          ...pinned.toReversed(),
        ].map((modelId) => ({ modelId, name: modelId }));
        const { models } = normalizeAcpRegistryLiveConfiguration(
          [],
          undefined,
          { currentModelId: "groq/model-0", availableModels: advertised },
          [...pinned, "openrouter/not-advertised"],
        );
        expect(models.slice(0, 4).map((model) => model.id)).toEqual([...pinned, "groq/model-0"]);
        expect(models).toHaveLength(256);
      }),
  );
});

describe("the OpenCode browser agent", () => {
  it("joins the config passed inline without dropping any of it", () => {
    const { OPENCODE_CONFIG_CONTENT: content } = withBrowserAgent({
      OPENCODE_CONFIG_CONTENT: '{"model":"a/b","agent":{"mine":{}}}',
    });
    expect(JSON.parse(content!)).toMatchObject({
      model: "a/b",
      agent: {
        mine: {},
        "kotrai-browser": { permission: { "*": "deny", "t3-code_browser_*": "allow" } },
      },
    });
    expect(withBrowserAgent({ OPENCODE_CONFIG_CONTENT: "{broken" })).toEqual({
      OPENCODE_CONFIG_CONTENT: "{broken",
    });
  });

  it.each([
    ["groq/openai/gpt-oss-120b", "build", "kotrai-browser"],
    ["opencode/deepseek-v4.1-flash-free", "kotrai-browser", "build"],
    ["opencode/deepseek-v4.1-flash-free", "plan", undefined],
  ])("puts %s, from %s, in %s", (model, current, mode) => {
    expect(openCodeModeForModel(model, current)).toBe(mode);
  });
});
