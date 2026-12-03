import { ProviderDriverKind, ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { VOICE_CALL_HINT } from "~/speech/voiceCall.logic";

import {
  withTaskTier,
  autoRoute,
  namedDispatch,
  claudeLast,
  TEAM_HINT,
  teamDispatch,
  foldGroupTurns,
  GROUP_TURN_TEXT,
  resolveLastAgentSelection,
  type AutoRoute,
} from "./composerNoteMode";

const claude: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
  options: [{ id: "effort", value: "high" }],
};
const codex: ModelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
const argon: ModelSelection = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-4-argon",
};
const runs = [
  { ordinal: 2, modelSelection: claude },
  { ordinal: 1, modelSelection: codex },
];
const noRoute: AutoRoute = { topic: null, general: null };
const generalCodex: AutoRoute = { topic: null, general: codex };
const topicCodex: AutoRoute = { topic: { reason: "code", selection: codex }, general: null };

describe("resolveLastAgentSelection", () => {
  it.each<
    [string, Partial<Parameters<typeof resolveLastAgentSelection>[0]>, ModelSelection | null]
  >([
    ["the latest run's agent, with its effort", { runs }, claude],
    ["a clear topic over the last agent", { runs, route: topicCodex }, codex],
    ["the general pick in a channel that never ran an agent", { route: generalCodex }, codex],
    [
      "the last agent that worked, though low on usage, when the general route is a sibling of the rejected model",
      {
        runs: [
          { ordinal: 1, modelSelection: claude },
          {
            ordinal: 2,
            modelSelection: { instanceId: codex.instanceId, model: "rejected-big" },
            status: "failed" as const,
          },
        ],
        canContinue: (s: ModelSelection) => s !== claude,
        route: generalCodex,
      },
      claude,
    ],
    [
      "the general pick when the last agent is gone",
      { runs, isRoutable: () => false, route: generalCodex },
      codex,
    ],
    ["a note with nothing to route to", {}, null],
    [
      "the general pick instead of a prepaid last agent",
      { runs, route: generalCodex, isPrepaid: (s) => s === claude },
      codex,
    ],
    [
      "the general pick instead of a last agent that is nearly out of usage",
      { runs, route: generalCodex, canContinue: (s) => s !== claude },
      codex,
    ],
    [
      "a picked agent that is nearly out of usage",
      { runs, pick: claude, canContinue: () => false },
      claude,
    ],
    [
      "the agent before a failed run, not the one that failed",
      {
        runs: [
          { ordinal: 1, modelSelection: claude },
          { ordinal: 2, modelSelection: codex, status: "failed" as const },
        ],
      },
      claude,
    ],
    [
      "the last working agent instead of a pick whose model the provider just rejected",
      {
        runs: [
          { ordinal: 1, modelSelection: claude, status: "completed" as const },
          { ordinal: 2, modelSelection: argon, status: "failed" as const },
        ],
        pick: argon,
      },
      claude,
    ],
    [
      "the general route when the rejected pick is the only agent that ran",
      {
        runs: [{ ordinal: 1, modelSelection: argon, status: "failed" as const }],
        pick: argon,
        route: generalCodex,
      },
      codex,
    ],
    [
      "a pick that failed once but completed a run since",
      {
        runs: [
          { ordinal: 1, modelSelection: argon, status: "failed" as const },
          { ordinal: 2, modelSelection: argon, status: "completed" as const },
        ],
        pick: argon,
      },
      argon,
    ],
    [
      "a pick whose same instance failed only on another model",
      {
        runs: [
          {
            ordinal: 1,
            modelSelection: { ...argon, model: "gemini-4-neon" },
            status: "failed" as const,
          },
        ],
        pick: argon,
      },
      argon,
    ],
    [
      "an earlier agent, not one whose model completed before and failed since",
      {
        runs: [
          { ordinal: 1, modelSelection: claude, status: "completed" as const },
          { ordinal: 2, modelSelection: argon, status: "completed" as const },
          { ordinal: 3, modelSelection: argon, status: "failed" as const },
        ],
      },
      claude,
    ],
    [
      "the last working agent instead of a topic whose model just failed",
      {
        runs: [
          { ordinal: 1, modelSelection: claude, status: "completed" as const },
          { ordinal: 2, modelSelection: codex, status: "failed" as const },
        ],
        route: topicCodex,
      },
      claude,
    ],
    ["the picked agent over a clear topic", { runs, route: topicCodex, pick: claude }, claude],
    [
      "the topic when the picked agent is gone",
      { route: topicCodex, pick: claude, isRoutable: (s) => s === codex },
      codex,
    ],
    ["a note while note mode is on, even with a pick", { noteMode: true, pick: claude }, null],
    [
      "a note while note mode is on, whatever the topic",
      { runs, noteMode: true, route: topicCodex },
      null,
    ],
  ])("%s", (_name, override, expected) => {
    expect(
      resolveLastAgentSelection({
        runs: [],
        noteMode: false,
        isRoutable: () => true,
        route: noRoute,
        pick: null,
        ...override,
      }),
    ).toEqual(expected);
  });
});

describe("autoRoute", () => {
  const entry = (instanceId: string, driverKind: string, slugs: string[], isAvailable = true) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driverKind: ProviderDriverKind.make(driverKind),
    isAvailable,
    models: slugs.map((slug) => ({ slug })),
  });
  const entries = [
    entry("claudeAgent", "claudeAgent", [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]),
    entry("codex", "codex", ["gpt-6-astra", "gpt-6.2-sol"]),
    entry("antigravity", "antigravity", ["gemini-4-argon", "gemini-3.8-flash"]),
    entry("opencode", "acpRegistry", [
      "openrouter/qwen/qwen3",
      "openrouter/deepseek/deepseek-v4.1-flash",
    ]),
  ];
  const pick = (prompt: string, list = entries) => {
    const route = autoRoute(prompt, list, codex);
    return { topic: route.topic?.selection.model ?? null, general: route.general?.model ?? null };
  };

  it.each([
    ["fix the failing test in the parser", "gpt-6.2-sol"],
    ["what's the latest news on humanoid robots", "gemini-3.8-flash"],
    ["scrape the prices off this website", null],
    ["help me plan the semester project", null],
    ["thanks!", null],
    [`hello there\n\n${VOICE_CALL_HINT}`, null],
    ["Gemini, what do you think about this plan?", "gemini-3.8-flash"],
    ["hey chatgpt how would you name it", "gpt-6.2-sol"],
    ["ok so ask Claude to fix the bug", "claude-opus-5-5"],
    ["compare gemini pricing plans", "gemini-3.8-flash"],
  ])("%s → %s", (prompt, topic) => {
    expect(pick(prompt).topic).toBe(topic);
  });

  it("sends jobs for several named agents to Claude to run at the same time", () => {
    const dispatch = namedDispatch("Gemini, look into grippers. ChatGPT, fix the parser.", entries);
    expect(dispatch?.lead.model).toBe("claude-opus-5-5");
    expect(dispatch?.hint).toContain('Gemini {providerInstanceId:"antigravity"');
    expect(dispatch?.hint).toContain('ChatGPT {providerInstanceId:"codex", model:"gpt-6.2-sol"}');
    expect(namedDispatch("Gemini, what do you think?", entries)).toBeNull();
  });

  it("sends a Team task to Claude to split across agents at once, cheap ones taking the bulk", () => {
    const team = teamDispatch(`@all build the app\n\n${TEAM_HINT}`, [
      ...entries,
      entry("acpRegistry_opencode", "acpRegistry", ["opencode/deepseek-v4.1-flash-free"]),
      entry("antigravity", "antigravity", ["gemini-4-argon", "gemini-3.8-flash"]),
    ]);
    expect(team?.lead.model).toBe("claude-opus-5-5");
    expect(team?.hint).toContain("ChatGPT Sol (deep reasoning");
    expect(team?.hint).toContain('model:"gpt-6.2-sol"');
    expect(team?.hint).toContain('model:"claude-sonnet-5-5"');
    expect(team?.hint).toContain(
      '{providerInstanceId:"acpRegistry_opencode", model:"opencode/deepseek-v4.1-flash-free"}',
    );
    expect(team?.hint).toContain("never private code or research");
    expect(team?.hint).toContain("local_ask FIRST");
    expect(teamDispatch("@all what do you all think?", entries)).toBeNull();
  });

  it("picks only the deepseek flash free model for the open slot, never other free ones", () => {
    const withSlow = (models: string[]) =>
      teamDispatch(`@all go\n\n${TEAM_HINT}`, [
        ...entries,
        entry("acpRegistry_opencode", "acpRegistry", models),
      ])?.hint;
    const mixed = withSlow(["opencode/big-pickle", "opencode/deepseek-v4.1-flash-free"]);
    expect(mixed).toContain('model:"opencode/deepseek-v4.1-flash-free"');
    expect(mixed).not.toContain("big-pickle");
    const slowOnly = withSlow(["opencode/big-pickle", "opencode/beam-free"]);
    expect(slowOnly).not.toContain("Open model");
    expect(slowOnly).not.toContain("acpRegistry_opencode");
  });

  it("falls back to Gemini Flash, not the channel's larger Gemini model, when Opus is out", () => {
    const argon = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-argon",
    };
    const withoutClaude = entries.filter((candidate) => candidate.driverKind !== "claudeAgent");
    expect(autoRoute("its there", withoutClaude, argon).general?.model).toBe("gemini-3.8-flash");
    const tiered = [
      entry("antigravity", "antigravity", ["gemini-4-argon", "gemini-3.8-flash-high"]),
    ];
    expect(autoRoute("its there", tiered, argon).general?.model).toBe("gemini-3.8-flash-high");
    const noFlash = [entry("antigravity", "antigravity", ["gemini-4-hydrogen", "gemini-4-argon"])];
    expect(autoRoute("its there", noFlash, argon).general?.model).toBe("gemini-4-argon");
  });

  it("sends everything else to Opus", () => {
    expect(pick("hey what's up").general).toBe("claude-opus-5-5");
  });

  it("skips agents that aren't available", () => {
    const withoutCodex = entries.filter((candidate) => candidate.driverKind !== "codex");
    expect(pick("fix the bug", withoutCodex).topic).toBeNull();
    expect(pick("fix the bug", [entry("codex", "codex", ["gpt-5.5"])]).general).toBe("gpt-5.5");
  });
});

describe("claudeLast", () => {
  it("moves Claude to the end and keeps the others in order", () => {
    const gemini: ModelSelection = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "g",
    };
    const order = claudeLast(
      [{ modelSelection: claude }, { modelSelection: codex }, { modelSelection: gemini }],
      (selection) => selection.instanceId === claude.instanceId,
    ).map((target) => target.modelSelection.instanceId);
    expect(order).toEqual(["codex", "antigravity", "claudeAgent"]);
  });
});

describe("foldGroupTurns", () => {
  it("shows a group message once, counting the agents queued behind it", () => {
    const folded = foldGroupTurns([
      { text: "@all plan it" },
      { text: GROUP_TURN_TEXT },
      { text: GROUP_TURN_TEXT },
      { text: "something else" },
    ]);
    expect(folded.map((item) => [item.text, item.followers])).toEqual([
      ["@all plan it", 2],
      ["something else", 0],
    ]);
  });

  it("keeps a group turn whose first message already ran", () => {
    expect(foldGroupTurns([{ text: GROUP_TURN_TEXT }]).map((item) => item.followers)).toEqual([0]);
  });
});

describe("withTaskTier", () => {
  const entry = (instanceId: string, driverKind: string, models: ReadonlyArray<string>) =>
    ({
      instanceId,
      driverKind,
      isAvailable: true,
      models: models.map((slug) => ({ slug })),
    }) as never;
  const entries = [
    entry("claude", "claudeAgent", ["claude-sonnet-5-5", "claude-opus-5-5"]),
    entry("local", "acpRegistry", ["gemma-basic"]),
  ];
  const route = { topic: null, general: null };
  const picked = (tier: "trivial" | "small_code") =>
    withTaskTier(route, tier, entries).topic?.selection.model;

  it("sends a task to its tier, moving up when that tier has no model", () => {
    expect(picked("trivial")).toBe("gemma-basic");
    expect(picked("small_code")).toBe("claude-sonnet-5-5");
  });

  it("leaves an agent asked for by name", () => {
    const asked = {
      topic: {
        reason: "asked for Gemini",
        selection: { instanceId: "g" as never, model: "flash" },
      },
      general: null,
    };
    expect(withTaskTier(asked, "hard", entries)).toBe(asked);
  });
});
