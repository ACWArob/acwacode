import {
  AuthOrchestrationOperateScope,
  VOICE_LIVE_PATH,
  type VoiceLiveFailure,
  type VoiceLiveRelayMessage,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Socket from "effect/socket/Socket";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";

// Google only documents the key as a query parameter, so this URL must never be logged.
const GEMINI_LIVE_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const KEYCHAIN_SERVICE = "kotrai-gemini";

/** The part of a WebSocket the relay uses toward Google. */
export interface LiveUpstream {
  binaryType: string;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: string | ArrayBuffer }) => void) | null;
  onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null;
  onerror: (() => void) | null;
  send(frame: string): void;
  close(): void;
}

type UpstreamEvent =
  | { readonly type: "open" }
  | { readonly type: "message"; readonly text: string }
  | { readonly type: "close"; readonly code: number; readonly reason: string };

// 1011 is how the Live API drops a call that ran out of quota.
const failureReason = (code: number, reason: string): VoiceLiveFailure =>
  code === 1011 || /429|quota|exhausted|rate.?limit/i.test(reason) ? "quota" : "unavailable";

/** Pipes one call between the app and Gemini until either side hangs up. */
export const runLiveRelay = Effect.fn("speech.runLiveRelay")(function* <R>(
  socket: Socket.Socket,
  readKey: Effect.Effect<string | undefined, never, R>,
  connect: (url: string) => LiveUpstream,
) {
  const writer = yield* socket.writer;
  const reader = yield* socket.reader;
  const send = (message: VoiceLiveRelayMessage) => writer.write(JSON.stringify(message));
  const fail = (reason: VoiceLiveFailure) =>
    send({ kotrai: { type: "failed", reason } }).pipe(
      Effect.andThen(writer.write(new Socket.CloseEvent(1000))),
    );

  const events = yield* Queue.unbounded<UpstreamEvent>();
  let upstream: LiveUpstream | undefined;

  const fromGemini = Effect.gen(function* () {
    const key = yield* readKey;
    if (!key) return yield* fail("no-key");
    upstream = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const created = connect(`${GEMINI_LIVE_URL}?key=${encodeURIComponent(key)}`);
        const decoder = new TextDecoder();
        const offer = (event: UpstreamEvent) => void Queue.offerUnsafe(events, event);
        created.binaryType = "arraybuffer";
        created.onopen = () => offer({ type: "open" });
        created.onmessage = ({ data }) =>
          offer({ type: "message", text: typeof data === "string" ? data : decoder.decode(data) });
        created.onclose = ({ code, reason }) => offer({ type: "close", code, reason });
        // A close always follows an error and carries what there is to know.
        created.onerror = () => {};
        return created;
      }),
      (created) => Effect.sync(() => created.close()),
    );
    while (true) {
      const event = yield* Queue.take(events);
      if (event.type === "open") yield* send({ kotrai: { type: "ready" } });
      else if (event.type === "message") yield* writer.write(event.text);
      else {
        yield* Effect.logWarning("Gemini Live closed", { code: event.code });
        return yield* fail(failureReason(event.code, event.reason));
      }
    }
  });

  // The app only sends after "ready", so nothing needs holding before Gemini is open.
  const fromApp = Effect.gen(function* () {
    while (true) {
      const frames = yield* reader.pull;
      yield* Effect.sync(() => {
        for (const frame of frames) if (typeof frame === "string") upstream?.send(frame);
      });
    }
  });

  yield* Effect.raceFirst(
    // Hold the app's side open until it answers the close.
    fromGemini.pipe(Effect.andThen(Effect.never)),
    fromApp,
  ).pipe(Effect.scoped, Effect.ignore);
});

const readKeychainKey = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
      {
        stdin: "ignore",
        stderr: "ignore",
      },
    ),
  );
  const [stdout, exitCode] = yield* Effect.all(
    [child.stdout.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: "unbounded" },
  );
  return exitCode === 0 ? stdout.trim() || undefined : undefined;
}).pipe(
  Effect.scoped,
  Effect.timeout("25 seconds"),
  // No Keychain on this machine reads the same as no saved key.
  Effect.orElseSucceed(() => undefined),
);

export const voiceLiveRouteLayer = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return HttpRouter.add(
      "GET",
      VOICE_LIVE_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const session = yield* auth
          .authenticateWebSocketUpgrade(request, "media")
          .pipe(Effect.result);
        if (session._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        if (!session.success.scopes.includes(AuthOrchestrationOperateScope))
          return HttpServerResponse.empty({ status: 403 });
        const socket = yield* request.upgrade;
        yield* runLiveRelay(
          socket,
          readKeychainKey.pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          ),
          (url) => new WebSocket(url) as unknown as LiveUpstream,
        ).pipe(Effect.scoped);
        return HttpServerResponse.empty();
      }),
    );
  }),
);
