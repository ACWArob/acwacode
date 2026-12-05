import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import type * as NetAddress from "effect/net/NetAddress";
import { expect } from "vite-plus/test";

import { type LiveUpstream, runLiveRelay } from "./live.ts";

/** Google's end of the relay, driven by the test. */
function fakeGemini(script: (upstream: LiveUpstream, frame: string | null) => void) {
  const sent: string[] = [];
  const state = { url: "" };
  const closed = Promise.withResolvers<void>();
  const connect = (url: string): LiveUpstream => {
    state.url = url;
    const upstream: LiveUpstream = {
      binaryType: "blob",
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send: (frame) => {
        sent.push(frame);
        script(upstream, frame);
      },
      close: () => closed.resolve(),
    };
    queueMicrotask(() => script(upstream, null));
    return upstream;
  };
  return { connect, sent, state, closed: closed.promise };
}

/** Everything the app receives until the relay hangs up; `reply` answers each message. */
const callRelay = Effect.fn("test.speech.callRelay")(function* (
  key: string | undefined,
  connect: (url: string) => LiveUpstream,
  reply: (message: string) => string | undefined = () => undefined,
) {
  const routes = HttpRouter.add(
    "GET",
    "/ws/voice-live",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const socket = yield* request.upgrade;
      yield* runLiveRelay(socket, Effect.succeed(key), connect).pipe(Effect.scoped);
      return HttpServerResponse.empty();
    }),
  );
  yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
  const server = yield* HttpServer.HttpServer;
  const address = server.address as NetAddress.InetAddress;
  const host = address._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
  return yield* Effect.promise(
    () =>
      new Promise<string[]>((resolve) => {
        const socket = new WebSocket(`ws://${host}:${address.port}/ws/voice-live`);
        const received: string[] = [];
        socket.onmessage = ({ data }) => {
          received.push(String(data));
          const answer = reply(String(data));
          if (answer) socket.send(answer);
        };
        socket.onclose = () => resolve(received);
      }),
  );
});

const failed = (reason: string) => JSON.stringify({ kotrai: { type: "failed", reason } });
const ready = JSON.stringify({ kotrai: { type: "ready" } });

it.live("relays both ways and reports running out of quota, keeping the key on the server", () => {
  const gemini = fakeGemini((upstream, frame) => {
    if (frame === null) return upstream.onopen?.();
    // Google sends its JSON in binary frames.
    upstream.onmessage?.({ data: new TextEncoder().encode('{"setupComplete":{}}').buffer });
    upstream.onclose?.({ code: 1011, reason: "Resource has been exhausted" });
  });
  return Effect.gen(function* () {
    const received = yield* callRelay("secret-key", gemini.connect, (message) =>
      message === ready ? '{"setup":{}}' : undefined,
    );
    expect(received).toEqual([ready, '{"setupComplete":{}}', failed("quota")]);
    expect(gemini.sent).toEqual(['{"setup":{}}']);
    expect(gemini.state.url).toContain("key=secret-key");
    // Hanging up releases Google's end too.
    yield* Effect.promise(() => gemini.closed);
  }).pipe(Effect.provide(NodeHttpServer.layerTest));
});

it.live.each([
  { code: 1008, reason: "429 Too Many Requests", expected: "quota" },
  { code: 1006, reason: "", expected: "unavailable" },
])("tells the app a $code close is $expected", ({ code, reason, expected }) => {
  const gemini = fakeGemini((upstream) => upstream.onclose?.({ code, reason }));
  return Effect.gen(function* () {
    expect(yield* callRelay("secret-key", gemini.connect)).toEqual([failed(expected)]);
  }).pipe(Effect.provide(NodeHttpServer.layerTest));
});

it.live("does not call Google without a saved key", () => {
  const gemini = fakeGemini(() => {});
  return Effect.gen(function* () {
    expect(yield* callRelay(undefined, gemini.connect)).toEqual([failed("no-key")]);
    expect(gemini.state.url).toBe("");
  }).pipe(Effect.provide(NodeHttpServer.layerTest));
});
