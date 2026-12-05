import { it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";
import { expect } from "vite-plus/test";

import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import { judgeNonResult } from "../textGeneration/updateVerdict.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { findLoggedRuns } from "./UpdateVerdicts.ts";

/** A local Gemma that calls anything mentioning a limit unfinished. */
const gemma = HttpClient.make((request) =>
  Effect.sync(() => {
    const body =
      request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    return HttpClientResponse.fromWeb(
      request,
      Response.json(
        request.url.endsWith("/models")
          ? { data: [{ id: "gemma-4-e4b" }] }
          : {
              choices: [
                { message: { content: `{"completed": ${!body.includes("usage limit")}}` } },
              ],
            },
      ),
    );
  }),
);

const answers: Record<string, string> = {
  limited: "I hit the usage limit before running the tests.",
  finished: "Fixed the parser and the tests pass.",
  silent: "",
};

const services = Layer.mergeAll(
  Layer.mock(ThreadManagement.ThreadManagementService)({
    getThreadRecords: ((threadId: ThreadId) =>
      threadId in answers
        ? Effect.succeed({ messages: [{ text: answers[threadId] }] })
        : Effect.fail("missing")) as never,
  }),
  Layer.mock(TextGenerators.TextGenerators)({
    isNonResult: (answer) =>
      judgeNonResult(answer).pipe(
        Effect.map((verdict) => verdict === true),
        Effect.provideService(HttpClient.HttpClient, gemma),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({
            LOCAL_MODEL_URL: "http://127.0.0.1:1111/v1",
            // Not this Mac's own lease file.
            LOCAL_MODEL_LEASE: "/nonexistent/deep.json",
          }),
        ),
      ),
  }),
);

it.effect("logs only the runs the local model says were left undone", () =>
  Effect.gen(function* () {
    const result = yield* findLoggedRuns({
      runs: ["limited", "finished", "silent", "unreadable"].map((id) => ({
        threadId: ThreadId.make(id),
        runId: RunId.make(`run-${id}`),
      })),
    });
    expect(result.threadIds).toEqual(["limited"]);
  }).pipe(Effect.provide(services)),
);
