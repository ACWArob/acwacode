// @effect-diagnostics nodeBuiltinImport:off -- Reads a small file without adding a service to every caller.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import { isLoopbackHost } from "../startupAccess.ts";

const ModelList = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.optional(Schema.String) })),
});
// scripts/local-chat-acp.mjs writes this and owns the rules; keep the two time limits in step.
const Lease = Schema.Struct({
  model: Schema.String,
  usedAt: Schema.optional(Schema.Number),
  swappingAt: Schema.optional(Schema.Number),
});
const SWAP_STALE_MS = 90_000;
const DEEP_IDLE_MS = 300_000;
const Completion = Schema.Struct({
  choices: Schema.Array(Schema.Struct({ message: Schema.Struct({ content: Schema.String }) })),
});

const decodeModelList = Schema.decodeUnknownEffect(ModelList);
const decodeCompletion = Schema.decodeUnknownEffect(Completion);
const decodeLease = Schema.decodeUnknownEffect(Schema.fromJsonString(Lease));

/** Only a server on this machine counts as local, so private text never leaves it. */
function localBaseUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      isLoopbackHost(url.hostname) &&
      !url.username &&
      !url.password
      ? `${url.origin}${url.pathname.replace(/\/+$/, "")}`
      : null;
  } catch {
    return null;
  }
}

/** LM Studio ids vary by download, and an unknown id is refused, so pick the installed Gemma. */
function pickGemmaModel(ids: readonly string[]): string | null {
  const gemma = ids.filter((id) => /gemma/i.test(id));
  return gemma.find((id) => /e4b/i.test(id)) ?? gemma[0] ?? null;
}

const localModelBase = Config.schema(Schema.String, "LOCAL_MODEL_URL").pipe(
  Config.withDefault("http://localhost:1111/v1"),
  Effect.map(localBaseUrl),
);

const listModels = Effect.fnUntraced(function* (url: string) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const list = yield* client
    .execute(HttpClientRequest.get(url))
    .pipe(Effect.flatMap((response) => response.json));
  return (yield* decodeModelList(list)).data;
});

const installedGemma = Effect.fnUntraced(function* (base: string) {
  return pickGemmaModel((yield* listModels(`${base}/models`)).map(({ id }) => id));
});

const readLease = Effect.gen(function* () {
  const file = yield* Config.schema(Schema.String, "LOCAL_MODEL_LEASE").pipe(
    Config.withDefault(NodePath.join(NodeOS.homedir(), ".kotrai-local", "deep.json")),
  );
  // A missing lease reads as empty, which fails to decode below.
  const text = yield* Effect.promise(() => NodeFSP.readFile(file, "utf8").catch(() => ""));
  return yield* decodeLease(text);
}).pipe(Effect.orElseSucceed(() => null));

/**
 * The model to ask now: whichever is already loaded, so a second one never joins it in memory.
 * Null while the local scripts are swapping models.
 */
const gemmaToAsk = Effect.fnUntraced(function* (base: string) {
  const lease = yield* readLease;
  const now = yield* Clock.currentTimeMillis;
  if (lease?.swappingAt !== undefined && now - lease.swappingAt < SWAP_STALE_MS) return null;
  const root = base.replace(/\/v1$/, "");
  // Only LM Studio's own listing says what is loaded; other servers just list what they have.
  const models = yield* listModels(`${root}/api/v0/models`).pipe(
    Effect.catch(() => listModels(`${base}/models`)),
  );
  let loaded = models.filter(({ id, state }) => state === "loaded" && !/embed/i.test(id));
  const deep = loaded.find(({ id }) => id === lease?.model)?.id;
  if (deep !== undefined) {
    if (lease?.usedAt === undefined || now - lease.usedAt < DEEP_IDLE_MS) return deep;
    // Deep work stopped a while ago: swap back. If the unload fails, keep using what is loaded.
    const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const unloaded = yield* client
      .execute(
        HttpClientRequest.post(`${root}/api/v1/models/unload`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ instance_id: deep }),
        ),
      )
      .pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
    if (!unloaded) return deep;
    loaded = loaded.filter(({ id }) => id !== deep);
  }
  return pickGemmaModel(loaded.map(({ id }) => id)) ?? pickGemmaModel(models.map(({ id }) => id));
});

/** Whether LM Studio's server answers and lists a Gemma, without loading anything. */
export const localGemmaReady = Effect.gen(function* () {
  const base = yield* localModelBase;
  return base !== null && (yield* installedGemma(base)) !== null;
}).pipe(
  Effect.timeout("2 seconds"),
  Effect.orElseSucceed(() => false),
);

/**
 * One non-streamed completion from Gemma on LM Studio. Null when no local Gemma answers, so
 * every caller has to have a plan without it.
 */
export const askLocalGemma = Effect.fn("LocalGemma.ask")(
  function* (body: {
    readonly messages: ReadonlyArray<{
      readonly role: "system" | "user";
      readonly content: string;
    }>;
    readonly max_tokens: number;
    readonly response_format?: unknown;
  }) {
    const base = yield* localModelBase;
    if (base === null) return null;
    const model = yield* gemmaToAsk(base);
    if (model === null) return null;
    const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const response = yield* client
      .execute(
        HttpClientRequest.post(`${base}/chat/completions`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            model,
            stream: false,
            temperature: 0,
            reasoning_effort: "none",
            ...body,
          }),
        ),
      )
      .pipe(Effect.flatMap((completion) => completion.json));
    const decoded = yield* decodeCompletion(response);
    return decoded.choices[0]?.message.content.trim() || null;
  },
  // A cold model loads on the first request.
  Effect.timeout("45 seconds"),
  Effect.orElseSucceed(() => null),
);
