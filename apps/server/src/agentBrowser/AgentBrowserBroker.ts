import {
  AgentBrowserNotConnectedError,
  AgentBrowserRefusedError,
  AgentBrowserTimeoutError,
  type AgentBrowserRequest,
  type AgentBrowserResponse,
  type AgentBrowserStreamEvent,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

type BrokerError =
  | AgentBrowserNotConnectedError
  | AgentBrowserRefusedError
  | AgentBrowserTimeoutError;

interface Host {
  readonly connectionId: string;
  readonly queue: Queue.Queue<AgentBrowserStreamEvent, Cause.Done>;
}

interface Pending {
  readonly connectionId: string;
  readonly deferred: Deferred.Deferred<unknown, BrokerError>;
}

/** Carries `browser_*` calls to the connected Chrome extension and its answers back. */
export class AgentBrowserBroker extends Context.Service<
  AgentBrowserBroker,
  {
    /** Registers an extension; its requests arrive on the stream until it closes. */
    readonly connect: (clientId: string) => Stream.Stream<AgentBrowserStreamEvent>;
    readonly respond: (response: AgentBrowserResponse) => Effect.Effect<void>;
    readonly request: (
      request: Omit<AgentBrowserRequest, "requestId">,
    ) => Effect.Effect<unknown, BrokerError>;
  }
>()("t3/agentBrowser/AgentBrowserBroker") {}

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  // Keyed by extension, newest last, so a reconnect replaces its own stale entry.
  const hosts = new Map<string, Host>();
  const pending = new Map<string, Pending>();

  const release = (clientId: string, host: Host) =>
    Effect.suspend(() => {
      if (hosts.get(clientId) === host) hosts.delete(clientId);
      const lost = [...pending.values()].filter(
        (entry) => entry.connectionId === host.connectionId,
      );
      return Effect.forEach(
        lost,
        (entry) => Deferred.fail(entry.deferred, new AgentBrowserNotConnectedError()),
        { discard: true },
      ).pipe(Effect.andThen(Queue.shutdown(host.queue)));
    });

  const connect: AgentBrowserBroker["Service"]["connect"] = (clientId) =>
    Stream.unwrap(
      Effect.acquireRelease(
        Effect.gen(function* () {
          const connectionId = yield* random.uuidV4().pipe(Effect.orDie);
          const queue = yield* Queue.unbounded<AgentBrowserStreamEvent, Cause.Done>();
          yield* Queue.offer(queue, { type: "connected", connectionId });
          const host = { connectionId, queue };
          const previous = hosts.get(clientId);
          if (previous !== undefined) yield* release(clientId, previous);
          hosts.set(clientId, host);
          return host;
        }),
        (host) => release(clientId, host),
      ).pipe(Effect.map((host) => Stream.fromQueue(host.queue))),
    );

  const respond: AgentBrowserBroker["Service"]["respond"] = Effect.fn("AgentBrowserBroker.respond")(
    function* (response) {
      const entry = pending.get(response.requestId);
      if (entry === undefined || entry.connectionId !== response.connectionId) return;
      pending.delete(response.requestId);
      yield* response.error === undefined
        ? Deferred.succeed(entry.deferred, response.result)
        : Deferred.fail(
            entry.deferred,
            new AgentBrowserRefusedError({
              reason: response.error.reason,
              explanation: response.error.message,
            }),
          );
    },
  );

  const request: AgentBrowserBroker["Service"]["request"] = Effect.fn("AgentBrowserBroker.request")(
    function* (input) {
      const host = [...hosts.values()].at(-1);
      if (host === undefined) return yield* new AgentBrowserNotConnectedError();
      const requestId = yield* random.uuidV4().pipe(Effect.orDie);
      const deferred = yield* Deferred.make<unknown, BrokerError>();
      pending.set(requestId, { connectionId: host.connectionId, deferred });
      return yield* Effect.gen(function* () {
        const offered = yield* Queue.offer(host.queue, {
          type: "request",
          connectionId: host.connectionId,
          request: { ...input, requestId },
        });
        if (!offered) return yield* new AgentBrowserNotConnectedError();
        // The extension times out first; the grace period lets its answer arrive.
        const answer = yield* Deferred.await(deferred).pipe(
          Effect.timeoutOption(input.timeoutMs + 5_000),
        );
        if (Option.isNone(answer)) {
          return yield* new AgentBrowserTimeoutError({
            operation: input.operation,
            timeoutMs: input.timeoutMs,
          });
        }
        return answer.value;
      }).pipe(Effect.ensuring(Effect.sync(() => pending.delete(requestId))));
    },
  );

  return AgentBrowserBroker.of({ connect, respond, request });
});

export const layer = Layer.effect(AgentBrowserBroker, make);
