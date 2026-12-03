import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import { isLoopbackHost } from "../startupAccess.ts";

const ModelList = Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) });
const Completion = Schema.Struct({
  choices: Schema.Array(Schema.Struct({ message: Schema.Struct({ content: Schema.String }) })),
});

const decodeModelList = Schema.decodeUnknownEffect(ModelList);
const decodeCompletion = Schema.decodeUnknownEffect(Completion);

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

const installedGemma = Effect.fnUntraced(function* (base: string) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const list = yield* client
    .execute(HttpClientRequest.get(`${base}/models`))
    .pipe(Effect.flatMap((response) => response.json));
  return pickGemmaModel((yield* decodeModelList(list)).data.map(({ id }) => id));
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
    const model = yield* installedGemma(base);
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
