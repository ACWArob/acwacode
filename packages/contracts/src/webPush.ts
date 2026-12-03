import * as Schema from "effect/Schema";

const Endpoint = Schema.String.check(Schema.isMaxLength(2048));

/** A browser's push subscription: where to send, and the keys only that browser can decrypt with. */
export const WebPushSubscribeInput = Schema.Struct({
  endpoint: Endpoint,
  p256dh: Schema.String.check(Schema.isMaxLength(128)),
  auth: Schema.String.check(Schema.isMaxLength(64)),
});
export type WebPushSubscribeInput = typeof WebPushSubscribeInput.Type;

export const WebPushUnsubscribeInput = Schema.Struct({ endpoint: Endpoint });
export type WebPushUnsubscribeInput = typeof WebPushUnsubscribeInput.Type;

export const WebPushKeyResult = Schema.Struct({ publicKey: Schema.String });

export class WebPushError extends Schema.TaggedError<WebPushError>()("WebPushError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** What the service worker receives. */
export const WebPushMessage = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  /** In-app route of the thread. */
  path: Schema.String,
  tag: Schema.String,
});
export type WebPushMessage = typeof WebPushMessage.Type;
