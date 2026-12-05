import type { RemoteUiCommand, RemoteUiCommandsSubscribeInput } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/** A slow client loses its oldest page flips rather than holding memory for them. */
const SUBSCRIBER_BACKLOG = 32;

/** View commands relayed between one environment's clients; held in memory only, never replayed. */
export class RemoteUiCommands extends Context.Service<
  RemoteUiCommands,
  {
    readonly publish: (command: RemoteUiCommand) => Effect.Effect<void>;
    /** Commands published from now on, except those the subscribing client sent. */
    readonly subscribe: (
      input: RemoteUiCommandsSubscribeInput,
    ) => Effect.Effect<Stream.Stream<RemoteUiCommand>, never, Scope.Scope>;
  }
>()("t3/noteSheets/RemoteUiCommands") {}

const make = Effect.gen(function* () {
  const commands = yield* PubSub.sliding<RemoteUiCommand>(SUBSCRIBER_BACKLOG);
  const publish = Effect.fn("RemoteUiCommands.publish")(function* (command: RemoteUiCommand) {
    yield* Effect.annotateCurrentSpan({ threadId: command.threadId, command: command.command });
    yield* PubSub.publish(commands, command);
  });
  const subscribe = Effect.fn("RemoteUiCommands.subscribe")(function* ({
    clientId,
  }: RemoteUiCommandsSubscribeInput) {
    const subscription = yield* PubSub.subscribe(commands);
    return Stream.fromSubscription(subscription).pipe(
      Stream.filter((command) => command.originClientId !== clientId),
    );
  });
  return RemoteUiCommands.of({ publish, subscribe });
});

export const layer = Layer.effect(RemoteUiCommands, make);
