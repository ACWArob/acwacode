import { type RemoteUiCommand, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as RemoteUiCommands from "./RemoteUiCommands.ts";

const command = (originClientId: string, issuedAt: number): RemoteUiCommand => ({
  threadId: ThreadId.make("thread"),
  command: "next-page",
  originClientId,
  issuedAt,
});

describe("RemoteUiCommands", () => {
  it.effect("delivers to every other subscriber, never back to the sender or to late ones", () =>
    Effect.gen(function* () {
      const commands = yield* RemoteUiCommands.RemoteUiCommands;
      const ipad = yield* Stream.toPull(yield* commands.subscribe({ clientId: "ipad" }));
      const phone = yield* Stream.toPull(yield* commands.subscribe({ clientId: "phone" }));

      yield* commands.publish(command("phone", 1));
      yield* commands.publish(command("ipad", 2));
      const late = yield* Stream.toPull(yield* commands.subscribe({ clientId: "mac" }));
      yield* commands.publish(command("phone", 3));

      // Each pull drains what is waiting, so these are everything each client was sent.
      expect((yield* ipad).map((entry) => entry.issuedAt)).toEqual([1, 3]);
      expect((yield* phone).map((entry) => entry.issuedAt)).toEqual([2]);
      expect((yield* late).map((entry) => entry.issuedAt)).toEqual([3]);
    }).pipe(Effect.scoped, Effect.provide(RemoteUiCommands.layer)),
  );
});
