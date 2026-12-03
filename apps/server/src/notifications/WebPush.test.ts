// @effect-diagnostics nodeBuiltinImport:off -- Makes the browser side of a subscription.
import { it } from "@effect/vitest";
import { AuthSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as NodeCrypto from "node:crypto";
import { expect } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as WebPush from "./WebPush.ts";

const browser = NodeCrypto.createECDH("prime256v1");
browser.generateKeys();
const device = (path: string, host = "web.push.apple.com") => ({
  endpoint: `https://${host}/${path}`,
  p256dh: browser.getPublicKey().toString("base64url"),
  auth: Buffer.alloc(16, 1).toString("base64url"),
});
const message = { title: "Input needed", body: "Docs", path: "/e/t", tag: "tag" };

it.effect("pushes only to signed-in devices, and forgets ones the push service dropped", () => {
  const secrets = new Map<string, Uint8Array>();
  const posted: string[] = [];
  const services = Layer.mergeAll(
    Layer.mock(ServerSecretStore.ServerSecretStore)({
      get: (name) => Effect.sync(() => Option.fromNullishOr(secrets.get(name))),
      set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    }),
    Layer.mock(SessionStore.SessionStore)({
      cookieName: "",
      legacyCookieName: undefined,
      listActive: () => Effect.succeed([{ sessionId: AuthSessionId.make("here") }] as never),
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          posted.push(request.url);
          return HttpClientResponse.fromWeb(
            request,
            new Response(null, { status: request.url.endsWith("/gone") ? 410 : 201 }),
          );
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    const push = yield* WebPush.make;
    const here = AuthSessionId.make("here");
    yield* push.subscribe(here, device("kept"));
    yield* push.subscribe(here, device("gone"));
    yield* push.subscribe(AuthSessionId.make("revoked"), device("revoked"));
    const rejected = yield* Effect.flip(push.subscribe(here, device("x", "evil.example")));
    expect(rejected._tag).toBe("WebPushError");

    yield* push.send(message, Number.MAX_SAFE_INTEGER);
    yield* push.send(message, Number.MAX_SAFE_INTEGER);
    expect(posted.map((url) => url.split("/").at(-1)).toSorted()).toEqual(["gone", "kept", "kept"]);

    // News older than the subscription is not pushed to it.
    yield* push.send(message, -1);
    expect(posted).toHaveLength(3);
  }).pipe(Effect.provide(services));
});
