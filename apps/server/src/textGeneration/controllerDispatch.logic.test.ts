import { it as effectIt } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { expect, it } from "vite-plus/test";
import { parseControllerDispatch, requestControllerDispatch } from "./controllerDispatch.ts";

const targets = [{ id: "docs" }, { id: "code" }];

it("routes one distinct task to each selected model in the original order", () => {
  expect(
    parseControllerDispatch(
      '{"assignments":[{"targetId":"code","task":"Fix the parser."},{"targetId":"docs","task":"Document the input format."}]}',
      targets,
    ),
  ).toEqual([
    { targetId: "docs", task: "Document the input format." },
    { targetId: "code", task: "Fix the parser." },
  ]);
});

it.each([
  "not JSON",
  '{"assignments":[{"targetId":"docs","task":"Write docs."}]}',
  '{"assignments":[{"targetId":"docs","task":"Write docs."},{"targetId":"docs","task":"Fix code."}]}',
  '{"assignments":[{"targetId":"docs","task":"Write docs."},{"targetId":"other","task":"Fix code."}]}',
  '{"assignments":[{"targetId":"docs","task":"Write docs."},{"targetId":"code","task":"  "}]}',
])("rejects unsafe or incomplete model output %s", (raw) => {
  expect(parseControllerDispatch(raw, targets)).toBeNull();
});

effectIt.effect("asks the installed local Gemma once and checks the returned target IDs", () =>
  Effect.gen(function* () {
    const requests: string[] = [];
    const http = HttpClient.make((request) => {
      requests.push(request.url);
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json(
            request.url.endsWith("/models")
              ? { data: [{ id: "nomic-embed" }, { id: "huihui-gemma-4-e4b-it" }] }
              : {
                  choices: [
                    {
                      message: {
                        content:
                          '{"assignments":[{"targetId":"code","task":"Fix it."},{"targetId":"docs","task":"Explain it."}]}',
                      },
                    },
                  ],
                },
          ),
        ),
      );
    });
    const result = yield* requestControllerDispatch("@code fix it and @docs explain it", [
      { id: "docs", label: "Docs" },
      { id: "code", label: "Code" },
    ]).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({
          LOCAL_MODEL_URL: "http://127.0.0.1:1111/v1",
          // Not this Mac's own lease file.
          LOCAL_MODEL_LEASE: "/nonexistent/deep.json",
        }),
      ),
    );
    expect(requests).toEqual([
      "http://127.0.0.1:1111/api/v0/models",
      "http://127.0.0.1:1111/v1/chat/completions",
    ]);
    expect(result).toEqual([
      { targetId: "docs", task: "Explain it." },
      { targetId: "code", task: "Fix it." },
    ]);
  }),
);
