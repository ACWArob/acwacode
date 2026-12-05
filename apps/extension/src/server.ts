/**
 * Pairing and the WebSocket RPC session, shared by the service worker and the side panel.
 */
import {
  bootstrapRemoteBearerSession,
  resolveRemoteWebSocketConnectionUrl,
} from "@t3tools/client-runtime/authorization";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  WsRpcGroup,
} from "@t3tools/contracts";
import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import { Socket } from "effect/socket";

export interface Pairing {
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly token: string;
}

const PAIRING_KEY = "pairing";

export const loadPairing = async () =>
  ((await chrome.storage.local.get(PAIRING_KEY))[PAIRING_KEY] as Pairing | undefined) ?? null;

export const forgetPairing = () => chrome.storage.local.remove(PAIRING_KEY);

export function onPairingChange(listener: () => void) {
  const changed = (changes: Record<string, unknown>, area: string) => {
    if (area === "local" && PAIRING_KEY in changes) listener();
  };
  chrome.storage.onChanged.addListener(changed);
  return () => chrome.storage.onChanged.removeListener(changed);
}

// A kotrai cookie in this browser would outrank the extension's own token.
const layerHttp = layerRemoteHttpClient((input, init) =>
  fetch(input, { ...init, credentials: "omit" }),
);

/** Spends a one-time pairing link on a token for this browser. */
export const pair = async (link: string) => {
  const target = resolveRemotePairingTarget({ pairingUrl: link });
  await Effect.runPromise(
    Effect.gen(function* () {
      const session = yield* bootstrapRemoteBearerSession({
        httpBaseUrl: target.httpBaseUrl,
        credential: target.credential,
        // Only what the panel and the host use, not everything a pairing link could grant.
        scopes: [
          AuthOrchestrationReadScope,
          AuthOrchestrationOperateScope,
          AuthPreviewOperateScope,
        ],
        clientMetadata: { label: "kotrai Chrome extension", deviceType: "desktop" },
      });
      yield* Effect.promise(() =>
        chrome.storage.local.set({
          [PAIRING_KEY]: {
            httpBaseUrl: target.httpBaseUrl,
            wsBaseUrl: target.wsBaseUrl,
            token: session.access_token,
          } satisfies Pairing,
        }),
      );
    }).pipe(Effect.provide(layerHttp)),
  );
};

const makeClient = RpcClient.make(WsRpcGroup);
export type ServerClient = Effect.Success<typeof makeClient>;

const connect = Effect.fn(function* (pairing: Pairing) {
  const url = new URL(
    yield* resolveRemoteWebSocketConnectionUrl({
      wsBaseUrl: pairing.wsBaseUrl,
      httpBaseUrl: pairing.httpBaseUrl,
      bearerToken: pairing.token,
    }).pipe(Effect.provide(layerHttp)),
  );
  url.searchParams.set(ORCHESTRATION_PROTOCOL_QUERY_PARAM, String(ORCHESTRATION_PROTOCOL_VERSION));
  // Built into the caller's scope: `Effect.provide` would close the socket once `make` returns.
  const protocol = yield* Layer.build(
    Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        retryTransientErrors: false,
        retryPolicy: Schedule.recurs(0),
      }),
    ).pipe(
      Layer.provide(Socket.layerWebSocket(url.toString())),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  );
  return yield* makeClient.pipe(Effect.provideContext(protocol));
});

export type ConnectionStatus = "connecting" | "connected" | "unreachable" | "expired";

const isAuthFailure = (cause: unknown) => /invalid_grant|unauthorized|401/i.test(String(cause));

/** Runs `session` on a live connection and reconnects whenever it ends. */
export const keepConnected = Effect.fn("Extension.keepConnected")(function* <E>(
  pairing: Pairing,
  session: (client: ServerClient) => Effect.Effect<unknown, E, Scope.Scope>,
  onStatus: (status: ConnectionStatus) => void,
) {
  yield* Effect.gen(function* () {
    onStatus("connecting");
    const client = yield* connect(pairing);
    yield* session(client);
  }).pipe(
    Effect.scoped,
    Effect.tapCause((cause) =>
      Effect.sync(() => onStatus(isAuthFailure(cause) ? "expired" : "unreachable")),
    ),
    Effect.ignoreCause,
    Effect.repeat(Schedule.spaced("3 seconds")),
  );
});
