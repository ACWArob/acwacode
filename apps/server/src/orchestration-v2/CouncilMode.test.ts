import {
  CommandId,
  MessageId,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import {
  COUNCIL_TURN_TEXT,
  councilActive,
  councilMembers,
  councilToggle,
  OPEN_EXECUTOR_HINT,
  planCouncil,
  toolModelFor,
} from "./CouncilMode.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const decodeProvider = Schema.decodeSync(ServerProvider);

const provider = (instanceId: string, driver: string, models: ReadonlyArray<string>, extra = {}) =>
  decodeProvider({
    instanceId,
    driver,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-25T00:00:00.000Z",
    models: models.map((slug, index) => ({
      slug,
      name: slug,
      isCustom: false,
      isDefault: index === 0,
      capabilities: null,
    })),
    ...extra,
  });

const providers = [
  provider("claudeAgent", "claudeAgent", ["claude-haiku-5-5", "claude-opus-5-5"]),
  provider("codex", "codex", ["gpt-6-astra", "gpt-6.2-sol"]),
  provider("antigravity", "antigravity", ["antigravity-default"]),
  provider("opencode", "acpRegistry", ["openrouter/deepseek/deepseek-v4.1-flash"]),
];

const send = (text: string, extra = {}) =>
  ({
    type: "message.dispatch",
    commandId: CommandId.make("send-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make("message-1"),
    text,
    attachments: [],
    titleSeed: "seed",
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
    ...extra,
  }) as const;

// Only a loosely worded hand-off asks the local classifier; none of these do.
const noLocalModel = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die("no local model request expected")),
);

const layer = (messages: ReadonlyArray<{ readonly role: string; readonly text: string }>) =>
  Layer.mergeAll(
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadSnapshotWindow: () => Effect.succeed({ projection: { messages } } as never),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed(providers) }),
    noLocalModel,
  );

it("reads council and solo as switches and nothing else", () => {
  assert.strictEqual(councilToggle(" Council. "), "on");
  assert.strictEqual(councilToggle("council off"), "off");
  assert.strictEqual(councilToggle("Solo"), "off");
  assert.strictEqual(councilToggle("ask the council about this"), null);
});

it("follows the latest switch the caller sent", () => {
  assert.isTrue(
    councilActive([
      { role: "user", text: "council" },
      { role: "assistant", text: "solo" },
    ]),
  );
  assert.isFalse(
    councilActive([
      { role: "user", text: "council" },
      { role: "user", text: "solo" },
    ]),
  );
  assert.isFalse(councilActive([{ role: "user", text: "hello" }]));
});

it("seats each ready subscription agent with its premier model, Claude last", () => {
  assert.deepStrictEqual(
    councilMembers([
      ...providers,
      provider("antigravity-2", "antigravity", ["x"], { auth: { status: "unauthenticated" } }),
    ]).map((selection) => selection.model),
    ["gpt-6.2-sol", "antigravity-default", "claude-opus-5-5"],
  );
  assert.deepStrictEqual(
    councilMembers([provider("codex", "codex", ["gpt-6.2-sol"], { status: "error" })]),
    [],
  );
  const usedUp = {
    usageLimits: {
      checkedAt: "2026-11-25T00:00:00.000Z",
      windows: [{ id: "5h", kind: "session", label: "5h", usedPercent: 90 }],
    },
  };
  assert.deepStrictEqual(
    councilMembers([
      provider("codex", "codex", ["gpt-6.2-sol"], usedUp),
      ...providers.slice(0, 1),
    ]).map((selection) => selection.model),
    ["claude-opus-5-5"],
  );
});

it.effect("turns council and solo into notes that start no run", () =>
  Effect.gen(function* () {
    const plan = yield* planCouncil(send("council"));
    assert.strictEqual(plan.type, "toggle");
    if (plan.type === "toggle") assert.strictEqual(plan.note.type, "message.post");
  }).pipe(Effect.provide(layer([]))),
);

it.effect("sends each message to every agent while council is on", () =>
  Effect.gen(function* () {
    const plan = yield* planCouncil(send("How should I grip a mug?"));
    if (plan.type !== "council") return assert.fail(`expected a council, got ${plan.type}`);
    assert.strictEqual(plan.main.modelSelection?.model, "gpt-6.2-sol");
    assert.strictEqual(plan.main.text, "How should I grip a mug?");
    assert.deepStrictEqual(
      plan.followers.map((follower) => [
        follower.modelSelection?.model,
        follower.text,
        follower.dispatchMode.type,
        follower.commandId,
        "titleSeed" in follower,
      ]),
      [
        ["antigravity-default", COUNCIL_TURN_TEXT, "queue_after_active", "send-1:council:1", false],
        ["claude-opus-5-5", COUNCIL_TURN_TEXT, "queue_after_active", "send-1:council:2", false],
      ],
    );
  }).pipe(Effect.provide(layer([{ role: "user", text: "council" }]))),
);

it.effect("leaves messages alone when council is off, mentioned or a steer", () =>
  Effect.gen(function* () {
    assert.strictEqual((yield* planCouncil(send("@codex fix it"))).type, "pass");
    assert.strictEqual(
      (yield* planCouncil(
        send("and also", { dispatchMode: { type: "steer_active", targetRunId: "run" } }),
      )).type,
      "pass",
    );
  }).pipe(Effect.provide(layer([{ role: "user", text: "council" }]))),
);

it.effect("does nothing after solo", () =>
  Effect.gen(function* () {
    assert.strictEqual((yield* planCouncil(send("hi"))).type, "pass");
  }).pipe(
    Effect.provide(
      layer([
        { role: "user", text: "council" },
        { role: "user", text: "solo" },
      ]),
    ),
  ),
);

it.effect("switch open hands the steps to the open model with the executor instructions", () =>
  Effect.gen(function* () {
    const plan = yield* planCouncil(send("switch open, use the lab account"));
    if (plan.type !== "reroute") return assert.fail(`expected a reroute, got ${plan.type}`);
    assert.deepStrictEqual(plan.command.modelSelection, {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "openrouter/deepseek/deepseek-v4.1-flash",
    });
    assert.strictEqual(
      plan.command.text,
      `switch open, use the lab account\n\n${OPEN_EXECUTOR_HINT}`,
    );
  }).pipe(Effect.provide(layer([]))),
);

it.effect("sends the next message back to Claude after a switch open", () =>
  Effect.gen(function* () {
    const open = {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "openrouter/deepseek/deepseek-v4.1-flash",
    };
    const next = yield* planCouncil(send("thanks, what now?", { modelSelection: open }));
    if (next.type !== "reroute") return assert.fail(`expected a reroute, got ${next.type}`);
    assert.strictEqual(next.command.modelSelection?.model, "claude-opus-5-5");
  }).pipe(Effect.provide(layer([{ role: "user", text: `switch open\n\n${OPEN_EXECUTOR_HINT}` }]))),
);

it.effect("leaves a chosen open model alone when no switch came before", () =>
  Effect.gen(function* () {
    const open = {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "openrouter/deepseek/deepseek-v4.1-flash",
    };
    assert.strictEqual((yield* planCouncil(send("go on", { modelSelection: open }))).type, "pass");
  }).pipe(Effect.provide(layer([{ role: "user", text: "fill the form" }]))),
);

it.effect("switch open prefers OpenCode's default open model, free ones included", () =>
  Effect.gen(function* () {
    const plan = yield* planCouncil(send("switch open"));
    if (plan.type !== "reroute") return assert.fail(`expected a reroute, got ${plan.type}`);
    assert.strictEqual(plan.command.modelSelection?.model, "opencode/deepseek-v4.1-flash-free");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        noLocalModel,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadSnapshotWindow: () => Effect.succeed({ projection: { messages: [] } } as never),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([
            provider("opencode", "acpRegistry", [
              "opencode/deepseek-v4.1-flash-free",
              "openrouter/deepseek/deepseek-v4.1-flash",
            ]),
          ]),
        }),
      ),
    ),
  ),
);

const localProviders = [
  ...providers,
  provider("localChat", "acpRegistry", ["gemma-basic", "local-agent"]),
];

it.effect("hands the proposed steps to the local agent, then returns to the earlier model", () => {
  const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };
  const local = { instanceId: ProviderInstanceId.make("localChat"), model: "local-agent" };
  const messages: Array<{ role: string; text: string }> = [
    { role: "assistant", text: "Run:\n```sh\nls -l\n```" },
  ];
  const services = Layer.mergeAll(
    layer([]),
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadSnapshotWindow: () =>
        Effect.succeed({
          projection: { messages, runs: [{ ordinal: 1, modelSelection: claude }] },
        } as never),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed(localProviders) }),
  );
  return Effect.gen(function* () {
    const handed = yield* planCouncil(send("let open weight do that", { modelSelection: claude }));
    assert.strictEqual(handed.type, "reroute");
    if (handed.type !== "reroute") return;
    assert.deepStrictEqual(handed.command.modelSelection, local);
    assert.include(handed.command.text, "```sh\nls -l\n```");
    messages.push({ role: "user", text: handed.command.text });
    const next = yield* planCouncil(send("thanks, now explain it", { modelSelection: local }));
    assert.deepStrictEqual(next.type === "reroute" && next.command.modelSelection, claude);
  }).pipe(Effect.provide(services));
});

const chatOnly = (model: string) => ({ instanceId: ProviderInstanceId.make("localChat"), model });

const routing = (options: { readonly localUp: boolean; readonly threadModel?: string }) =>
  Layer.mergeAll(
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadSnapshotWindow: () =>
        Effect.succeed({
          projection: {
            messages: [],
            runs: [],
            thread: { modelSelection: chatOnly(options.threadModel ?? "gemma-assisted") },
          },
        } as never),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([
        provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"]),
        provider("localChat", "acpRegistry", ["gemma-basic", "gemma-assisted", "local-agent"]),
      ]),
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            options.localUp
              ? Response.json({ data: [{ id: "gemma-4-e4b-it" }] })
              : new Response(null, { status: 503 }),
          ),
        ),
      ),
    ),
  );

const REPORTED_MESSAGES = [
  "get this skill for anything claude and codex related pls  https://github.com/guillaumemeyer/watermarks-remover",
  "ok do it",
  "continue",
];

it.effect("moves action messages off chat-only local models onto the local agent", () =>
  Effect.gen(function* () {
    for (const model of ["qwen-deep", "gemma-assisted", "gemma-basic"]) {
      for (const text of REPORTED_MESSAGES) {
        const plan = yield* planCouncil(send(text, { modelSelection: chatOnly(model) }));
        assert.deepStrictEqual(
          plan.type === "reroute" && plan.command.modelSelection,
          chatOnly("local-agent"),
          `${model}: ${text}`,
        );
      }
    }
    // A follow-up that keeps the thread's model escalates too, and questions stay put.
    const followUp = yield* planCouncil(send("continue"));
    assert.deepStrictEqual(
      followUp.type === "reroute" && followUp.command.modelSelection,
      chatOnly("local-agent"),
    );
    assert.strictEqual((yield* planCouncil(send("what is a watermark?"))).type, "pass");
    const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };
    assert.strictEqual(
      (yield* planCouncil(send("do it", { modelSelection: claude }))).type,
      "pass",
    );
  }).pipe(Effect.provide(routing({ localUp: true }))),
);

it.effect("sends an action with a picture to Sonnet, since the local agent reads text only", () =>
  Effect.gen(function* () {
    const tool = yield* toolModelFor(chatOnly("gemma-basic"), "fix the code in this file", [
      { type: "image" },
    ]);
    assert.strictEqual(tool?.model, "claude-sonnet-5-5");
  }).pipe(Effect.provide(routing({ localUp: true }))),
);

it.effect("sends actions to Claude Sonnet when the local model server is down", () =>
  Effect.gen(function* () {
    for (const text of REPORTED_MESSAGES) {
      assert.deepStrictEqual(yield* toolModelFor(chatOnly("qwen-deep"), text), {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-5-5",
      });
    }
    assert.isNull(yield* toolModelFor(chatOnly("qwen-deep"), "what is a watermark?"));
  }).pipe(Effect.provide(routing({ localUp: false }))),
);
