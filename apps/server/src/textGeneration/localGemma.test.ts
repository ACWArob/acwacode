// @effect-diagnostics nodeBuiltinImport:off -- Writes the lease file the local agent scripts share.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { expect } from "vite-plus/test";

import { askLocalGemma } from "./localGemma.ts";

const E4B = "huihui-gemma-4-e4b-it";
const DEEP = "huihui-gemma-4-12b-it";
const MINUTE = 60_000;

// Each row: the shared lease at minute 10, what LM Studio has loaded, and what the server then does.
it.effect.each([
  ["nothing loaded", undefined, [], E4B, []],
  ["deep work just now", { model: DEEP, usedAt: 9 * MINUTE }, [DEEP], DEEP, []],
  ["deep loaded by hand", undefined, [DEEP], DEEP, []],
  ["a swap under way", { model: DEEP, swappingAt: 10 * MINUTE }, [], null, []],
  ["deep idle past its TTL", { model: DEEP, usedAt: 0 }, [DEEP], E4B, [DEEP]],
] as const)(
  "with %s, asks without putting a second model in memory",
  ([, lease, loaded, asked, unloaded]) =>
    Effect.gen(function* () {
      const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-gemma-"));
      const file = NodePath.join(directory, "deep.json");
      if (lease) NodeFS.writeFileSync(file, JSON.stringify(lease));
      const sent: Array<{ url: string; body: { model?: string; instance_id?: string } }> = [];
      const http = HttpClient.make((request) =>
        Effect.sync(() => {
          const body =
            request.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(request.body.body))
              : {};
          sent.push({ url: request.url, body });
          return HttpClientResponse.fromWeb(
            request,
            Response.json(
              request.url.endsWith("/models")
                ? {
                    data: [E4B, DEEP].map((id) => ({
                      id,
                      state: (loaded as ReadonlyArray<string>).includes(id)
                        ? "loaded"
                        : "not-loaded",
                    })),
                  }
                : { choices: [{ message: { content: "ok" } }] },
            ),
          );
        }),
      );
      yield* TestClock.adjust(10 * MINUTE);
      const answer = yield* askLocalGemma({ max_tokens: 10, messages: [] }).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({
            LOCAL_MODEL_URL: "http://127.0.0.1:1111/v1",
            LOCAL_MODEL_LEASE: file,
          }),
        ),
      );
      NodeFS.rmSync(directory, { recursive: true, force: true });
      expect(answer).toBe(asked === null ? null : "ok");
      expect(sent.find((call) => call.url.endsWith("/chat/completions"))?.body.model ?? null).toBe(
        asked,
      );
      expect(
        sent
          .filter((call) => call.url.endsWith("/api/v1/models/unload"))
          .map((c) => c.body.instance_id),
      ).toEqual(unloaded);
    }),
);
