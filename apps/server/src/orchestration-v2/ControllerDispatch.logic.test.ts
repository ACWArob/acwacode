import { MessageId, ModelSelection, RunId, ThreadId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { dispatchParentRun, startDispatch } from "./ControllerDispatch.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const messageId = MessageId.make("message-1");
const run = (status: string) =>
  ({ id: RunId.make("run-1"), userMessageId: messageId, rootNodeId: "node-1", status }) as never;

it("waits for the message's run to be live before it can parent tasks", () => {
  assert.strictEqual(dispatchParentRun([], messageId).type, "wait");
  assert.strictEqual(dispatchParentRun([run("preparing")], messageId).type, "wait");
  assert.strictEqual(dispatchParentRun([run("starting")], messageId).type, "ready");
  assert.strictEqual(dispatchParentRun([run("completed")], messageId).type, "ended");
});

it.effect("starts every assignment under that run and reports the ones refused", () => {
  const commands: Array<Record<string, unknown>> = [];
  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadEventSequence: () => Effect.succeed(0),
    getThreadRecords: () =>
      Effect.succeed({
        thread: { runtimeMode: "full-access", interactionMode: "default" },
        runs: [run("running")],
      } as never),
    dispatch: (command) => {
      commands.push(command as never);
      return commands.length === 2
        ? Effect.fail(new Error("provider is off") as never)
        : Effect.succeed({} as never);
    },
  });
  const modelSelection = ModelSelection.make({
    instanceId: "codex" as never,
    model: "gpt-6.2-sol",
  });
  return Effect.gen(function* () {
    const result = yield* startDispatch({
      threadId: ThreadId.make("thread-1"),
      messageId,
      assignments: [
        { modelSelection, title: "Sol", task: "Fix it." },
        { modelSelection, title: "Flash", task: "Explain it." },
      ],
    });
    assert.deepStrictEqual(result, { started: 1, failures: ["Flash: provider is off"] });
    assert.deepStrictEqual(
      commands.map(({ commandId, parentRunId, task }) => [
        commandId,
        parentRunId,
        String(task).split("\n")[0],
      ]),
      [
        ["controller:message-1:0", "run-1", "Fix it."],
        ["controller:message-1:1", "run-1", "Explain it."],
      ],
    );
  }).pipe(Effect.provide(Layer.mergeAll(threads, Layer.mock(Orchestrator.OrchestratorV2)({}))));
});
