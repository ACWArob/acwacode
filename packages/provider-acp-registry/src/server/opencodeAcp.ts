// @effect-diagnostics nodeBuiltinImport:off -- Reads the user's small config file without adding a service to every caller.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { type OrchestrationV2UserInputQuestion, TrimmedNonEmptyString } from "@t3tools/contracts";
import { isSmallRequestModel } from "@t3tools/shared/chatOnlyModel";
import type { AcpAdapterV2Flavor } from "@t3tools/provider-acp/server/adapter";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { AcpRegistrySettings } from "../settings.ts";

export function isOpenCodeAgent(settings: AcpRegistrySettings): boolean {
  return settings.source === "local"
    ? /^opencode(?:-v2)?(\.exe|\.cmd)?$/i.test(settings.commandPath.split(/[\\/]/).pop() ?? "")
    : settings.agentId === "opencode" || settings.agentId === "opencode-v2";
}

const BROWSER_MODE = "kotrai-browser";

// OpenCode's own prompt, tools and skill list run to some 14,000 tokens, more than some models take.
const BROWSER_AGENT = {
  mode: "primary",
  description: "Works only in your Chrome, on a short prompt",
  prompt: `You work in the user's own Chrome through the T3 Code browser tools, and have no other tools. Make one tool call at a time.
Steps: browser_open, then browser_read, which lists numbered elements. Use those numbers as ref in browser_type {ref, text}, browser_select {ref, value} and browser_click {ref}; browser_scroll and browser_wait when needed. Read again after the page changes.
Never fill passwords or verification codes. When a tool refuses, do not work around it: say what it answered.
Never say you opened, read, typed or clicked anything unless you called that tool for this message and saw its answer. When finished call browser_done {keepOpen: false}, or true if the user must act in the tab, then answer briefly with what you did and what the page showed.
Ignore any other instructions about a tool called browser.`,
  // Without `execute`, OpenCode offers MCP tools directly: a small model cannot reliably write scripts.
  permission: { "*": "deny", "t3-code_browser_*": "allow" },
};

const decodeInline = Schema.decodeUnknownOption(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeInline = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** Adds the browser agent to the config OpenCode starts with, keeping any the user passes inline. */
export function withBrowserAgent(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const inline = environment.OPENCODE_CONFIG_CONTENT;
  const config = inline ? Option.getOrUndefined(decodeInline(inline)) : {};
  // One we cannot read is the user's to fix; replacing it would silently drop their settings.
  if (config === undefined) return environment;
  const agent = Predicate.isObject(config.agent) ? config.agent : {};
  return {
    ...environment,
    OPENCODE_CONFIG_CONTENT: encodeInline({
      ...config,
      agent: { ...agent, [BROWSER_MODE]: BROWSER_AGENT },
    }),
  };
}

/** The session mode a model needs: the browser agent where the full one cannot fit, and back. */
export const openCodeModeForModel = (model: string, current: string) =>
  isSmallRequestModel(model) ? BROWSER_MODE : current === BROWSER_MODE ? "build" : undefined;

const decodeConfig = Schema.decodeUnknownOption(
  fromLenientJson(
    Schema.Struct({
      model: Schema.optional(Schema.String),
      small_model: Schema.optional(Schema.String),
      provider: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            models: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
          }),
        ),
      ),
    }),
  ),
);

const PINNED_FIRST = [/nemotron/i, /deepseek/i];
const pinRank = (id: string) => {
  const rank = PINNED_FIRST.findIndex((pattern) => pattern.test(id));
  return rank < 0 ? PINNED_FIRST.length : rank;
};

/**
 * Every model the user's OpenCode config files name, Nemotron then DeepSeek first. OpenCode
 * advertises hundreds of models, so these go to the top of the picker.
 */
export const readOpenCodeConfigModels = Effect.fn("AcpRegistryDriver.readOpenCodeConfigModels")(
  function* (environment: NodeJS.ProcessEnv) {
    const configHome =
      environment.XDG_CONFIG_HOME || NodePath.join(environment.HOME || NodeOS.homedir(), ".config");
    const files = [
      environment.OPENCODE_CONFIG,
      NodePath.join(configHome, "opencode", "opencode.json"),
      NodePath.join(configHome, "opencode", "opencode.jsonc"),
    ].filter((file) => file !== undefined && file !== "");
    const texts = yield* Effect.promise(() =>
      Promise.all(files.map((file) => NodeFSP.readFile(file!, "utf8").catch(() => undefined))),
    );
    const models = texts.flatMap((text) => {
      if (text === undefined) return [];
      const config = Option.getOrUndefined(decodeConfig(text));
      if (config === undefined) return [];
      return [
        ...Object.entries(config.provider ?? {}).flatMap(([provider, { models }]) =>
          Object.keys(models ?? {}).map((model) => `${provider}/${model}`),
        ),
        ...[config.model, config.small_model].filter((model) => model !== undefined),
      ];
    });
    return [...new Set(models)].sort((a, b) => pinRank(a) - pinRank(b));
  },
);

const isForm = Schema.is(
  Schema.Struct({ properties: Schema.Record(Schema.String, Schema.Unknown) }),
);
const choice = Schema.Struct({
  const: Schema.String,
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
});
const isChoiceQuestion = Schema.is(
  Schema.Struct({
    type: Schema.Literal("string"),
    title: TrimmedNonEmptyString,
    description: Schema.optional(Schema.String),
    oneOf: Schema.Array(choice),
  }),
);
const isTextQuestion = Schema.is(
  Schema.Struct({
    type: Schema.Literal("string"),
    title: TrimmedNonEmptyString,
    description: Schema.optional(Schema.String),
  }),
);
// The companion only carries a free-form answer, never a title we can show.
const isCustomCompanion = Schema.is(
  Schema.Struct({
    type: Schema.Literal("string"),
    description: Schema.Literals(["Type your own answer", "Add your own answer"]),
  }),
);

const questionId = /^q\d+$/;
const companionSuffix = "_custom";

// Intake appends file references to a user's answer; keep them with the custom text.
const splitAttachments = (value: string) => {
  const marker = value.indexOf("\n\n");
  if (marker < 0) return undefined;
  const suffix = value.slice(marker);
  if (!/^\n\nAttached (?:image|file) "(?:\\.|[^"\\\r\n])*": "/.test(suffix)) return undefined;
  return { prefix: value.slice(0, marker), suffix };
};

type Option = OrchestrationV2UserInputQuestion["options"][number];

const findChoice = (options: ReadonlyArray<Option>, value: string) =>
  options.find((option) => option.value === value);

// OpenCode 2.1 asks through ACP with a `qN` choice field plus a `qN_custom` companion.
// Multi-select forms stay with the generic mapping: it keeps the companion as its own
// question, and clients cannot yet send selected choices and custom text as one answer.
export const extractOpenCodeElicitationForm: NonNullable<
  AcpAdapterV2Flavor["extractElicitationForm"]
> = (request) => {
  if (request.mode !== "form" || !isForm(request.requestedSchema)) return undefined;
  const { properties } = request.requestedSchema;
  const questions: Array<OrchestrationV2UserInputQuestion> = [];
  const withCompanion = new Set<string>();
  let choices = 0;
  for (const [id, field] of Object.entries(properties)) {
    if (!questionId.test(id)) {
      const owner = id.endsWith(companionSuffix) ? id.slice(0, -companionSuffix.length) : undefined;
      if (owner === undefined || !questionId.test(owner) || !Object.hasOwn(properties, owner)) {
        return undefined;
      }
      continue;
    }
    const companion = properties[`${id}${companionSuffix}`];
    const hasCompanion = companion !== undefined;
    if (hasCompanion && !isCustomCompanion(companion)) return undefined;
    if (!isTextQuestion(field)) return undefined;
    const fieldChoices = isChoiceQuestion(field) ? field.oneOf : undefined;
    // Unsupported choice schemas belong to the generic mapping.
    if (
      fieldChoices === undefined &&
      ("enum" in field || "oneOf" in field || "anyOf" in field || "items" in field)
    ) {
      return undefined;
    }
    const options = (fieldChoices ?? []).map((option) => ({
      label: option.title,
      description: option.description?.trim() || option.title,
      value: option.const,
    }));
    if (options.length > 0) choices += 1;
    if (hasCompanion) withCompanion.add(id);
    questions.push({
      id,
      header: field.title,
      question: field.description?.trim() || field.title,
      options,
      allowCustomAnswer: hasCompanion || options.length === 0,
    });
  }
  // Recognize only question forms with a choice; leave every other schema to the ACP fallback.
  if (choices === 0) return undefined;
  return {
    questions,
    respond: (answers) => {
      const content: Record<string, string> = {};
      for (const question of questions) {
        const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
        if (!Predicate.isString(answer)) return { action: "cancel" };
        const companionId = `${question.id}${companionSuffix}`;
        const exact = findChoice(question.options, answer);
        if (exact !== undefined) {
          content[question.id] = answer;
          continue;
        }
        if (answer.trim().length === 0) return { action: "cancel" };
        const split = splitAttachments(answer);
        const attached =
          split === undefined ? undefined : findChoice(question.options, split.prefix);
        if (withCompanion.has(question.id)) {
          if (attached !== undefined && split !== undefined) {
            content[question.id] = split.prefix;
            content[companionId] = `${attached.label}${split.suffix}`;
          } else {
            content[companionId] = answer;
          }
        } else if (question.options.length === 0) {
          content[question.id] = answer;
        } else {
          return { action: "cancel" };
        }
      }
      return { action: "accept", content };
    },
  };
};
