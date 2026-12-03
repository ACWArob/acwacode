import {
  AuthSessionId,
  WebPushError,
  WebPushMessage,
  type WebPushSubscribeInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { encryptPushPayload, generateVapidKeys, vapidAuthorization } from "./webPushProtocol.ts";

const KEYS_SECRET = "web-push-vapid-keys";
const SUBSCRIPTIONS_SECRET = "web-push-subscriptions";
const MAX_SUBSCRIPTIONS = 50;

// The server posts to whatever a client registers, so only real push services are accepted.
const PUSH_SERVICE_HOSTS = [
  /^fcm\.googleapis\.com$/u,
  /^([a-z0-9-]+\.)*push\.apple\.com$/u,
  /^updates\.push\.services\.mozilla\.com$/u,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/u,
];

const Keys = Schema.fromJsonString(
  Schema.Struct({ publicKey: Schema.String, privateKey: Schema.String }),
);
const Subscriptions = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      sessionId: AuthSessionId,
      endpoint: Schema.String,
      p256dh: Schema.String,
      auth: Schema.String,
      /** When this device first subscribed; nothing older is pushed to it. */
      since: Schema.Number,
    }),
  ),
);
const encodeKeys = Schema.encodeEffect(Keys);
const decodeKeys = Schema.decodeEffect(Keys);
const encodeSubscriptions = Schema.encodeEffect(Subscriptions);
const decodeSubscriptions = Schema.decodeEffect(Subscriptions);
const encodeMessage = Schema.encodeSync(Schema.fromJsonString(WebPushMessage));

function isPushSubscription(input: WebPushSubscribeInput): boolean {
  try {
    const url = new URL(input.endpoint);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname)) &&
      Buffer.from(input.p256dh, "base64url").length === 65 &&
      Buffer.from(input.auth, "base64url").length === 16
    );
  } catch {
    return false;
  }
}

export class WebPush extends Context.Service<
  WebPush,
  {
    readonly publicKey: Effect.Effect<string, WebPushError>;
    readonly subscribe: (
      sessionId: AuthSessionId,
      input: WebPushSubscribeInput,
    ) => Effect.Effect<void, WebPushError>;
    readonly unsubscribe: (endpoint: string) => Effect.Effect<void, WebPushError>;
    readonly hasSubscriptions: Effect.Effect<boolean>;
    /** Sends to every signed-in device that subscribed before `since`. Failures are logged. */
    readonly send: (message: WebPushMessage, since: number) => Effect.Effect<void>;
  }
>()("t3/notifications/WebPush") {}

/** @public */
export const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sessions = yield* SessionStore.SessionStore;
  const http = yield* HttpClient.HttpClient;
  const writes = yield* Semaphore.make(1);

  const failed = (detail: string) => () => new WebPushError({ detail });
  const readText = (name: string) =>
    secrets.get(name).pipe(Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))));
  const writeText = (name: string, text: string) =>
    secrets.set(name, new TextEncoder().encode(text));

  const keys = writes
    .withPermit(
      Effect.gen(function* () {
        const stored = yield* readText(KEYS_SECRET);
        if (Option.isSome(stored)) return yield* decodeKeys(stored.value);
        const created = generateVapidKeys();
        yield* writeText(KEYS_SECRET, yield* encodeKeys(created));
        return created;
      }),
    )
    .pipe(Effect.mapError(failed("Couldn’t read this server’s push keys.")));

  const load = readText(SUBSCRIPTIONS_SECRET).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed([]),
        onSome: (text) => decodeSubscriptions(text),
      }),
    ),
  );
  type Stored = Effect.Success<typeof load>;
  const update = (change: (current: Stored) => Stored) =>
    writes.withPermit(
      load.pipe(
        Effect.flatMap((current) => encodeSubscriptions(change(current))),
        Effect.flatMap((text) => writeText(SUBSCRIPTIONS_SECRET, text)),
      ),
    );

  const subscribe: WebPush["Service"]["subscribe"] = Effect.fn("WebPush.subscribe")(
    function* (sessionId, input) {
      if (!isPushSubscription(input)) {
        return yield* new WebPushError({ detail: "That isn’t a browser push subscription." });
      }
      const now = yield* Clock.currentTimeMillis;
      yield* update((current) => {
        const since = current.find((item) => item.endpoint === input.endpoint)?.since ?? now;
        return [
          ...current.filter((item) => item.endpoint !== input.endpoint),
          { ...input, sessionId, since },
        ].slice(-MAX_SUBSCRIPTIONS);
      }).pipe(Effect.mapError(failed("Couldn’t save this device’s subscription.")));
    },
  );

  const unsubscribe: WebPush["Service"]["unsubscribe"] = Effect.fn("WebPush.unsubscribe")(
    function* (endpoint) {
      yield* update((current) => current.filter((item) => item.endpoint !== endpoint)).pipe(
        Effect.mapError(failed("Couldn’t remove this device’s subscription.")),
      );
    },
  );

  const send: WebPush["Service"]["send"] = Effect.fn("WebPush.send")(
    function* (message, since) {
      // A revoked or expired sign-in stops hearing about threads at once.
      const signedIn = new Set((yield* sessions.listActive()).map((session) => session.sessionId));
      const targets = (yield* load).filter(
        (item) => signedIn.has(item.sessionId) && item.since < since,
      );
      if (targets.length === 0) return;
      const vapid = yield* keys;
      const payload = Buffer.from(encodeMessage(message));
      const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      yield* Effect.forEach(
        targets,
        (target) =>
          Effect.gen(function* () {
            const response = yield* http.execute(
              HttpClientRequest.post(target.endpoint).pipe(
                HttpClientRequest.setHeaders({
                  authorization: vapidAuthorization(target.endpoint, vapid, nowSeconds),
                  "content-encoding": "aes128gcm",
                  ttl: "86400",
                  urgency: "high",
                }),
                HttpClientRequest.bodyUint8Array(
                  new Uint8Array(encryptPushPayload(payload, target)),
                  "application/octet-stream",
                ),
              ),
            );
            // The browser dropped this subscription.
            if (response.status === 404 || response.status === 410) {
              yield* unsubscribe(target.endpoint);
            } else if (response.status >= 300) {
              yield* Effect.logWarning("push service refused a notification", {
                status: response.status,
              });
            }
          }).pipe(
            Effect.timeout("10 seconds"),
            // The cause can carry the endpoint, which is a capability URL.
            Effect.catchCause(() => Effect.logWarning("push notification was not delivered")),
          ),
        { concurrency: 4, discard: true },
      );
    },
    Effect.catchCause(() => Effect.logWarning("push notifications could not be sent")),
  );

  return WebPush.of({
    publicKey: keys.pipe(Effect.map((value) => value.publicKey)),
    subscribe,
    unsubscribe,
    hasSubscriptions: load.pipe(
      Effect.map((current) => current.length > 0),
      Effect.orElseSucceed(() => false),
    ),
    send,
  });
});

export const layer = Layer.effect(WebPush, make).pipe(Layer.provide(FetchHttpClient.layer));
