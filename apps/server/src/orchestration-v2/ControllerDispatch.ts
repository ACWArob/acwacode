import {
  CommandId,
  type MessageId,
  type OrchestrationV2Run,
  OrchestrationV2StartDispatchError,
  type OrchestrationV2StartDispatchInput,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/** Where the run a message started stands, as a parent for child tasks. */
export function dispatchParentRun(runs: ReadonlyArray<OrchestrationV2Run>, messageId: MessageId) {
  const run = runs.find((candidate) => candidate.userMessageId === messageId);
  // A new worktree is not there yet while preparing, and children share the parent's checkout.
  if (run === undefined || run.status === "preparing" || run.status === "queued") {
    return { type: "wait" } as const;
  }
  return ThreadManagement.isActiveRun(run) && run.rootNodeId !== null
    ? ({ type: "ready", run, rootNodeId: run.rootNodeId } as const)
    : ({ type: "ended" } as const);
}

const awaitParentRun = Effect.fn("ControllerDispatch.awaitParentRun")(function* (
  threadId: ThreadId,
  messageId: MessageId,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const read = threads.getThreadRecords(threadId, ["runs"]).pipe(
    Effect.map((records) => ({
      thread: records.thread,
      parent: dispatchParentRun(records.runs, messageId),
    })),
  );
  // Taken before the first read, so a run update in between still replays.
  const afterSequence = yield* threads.getThreadEventSequence(threadId);
  const first = yield* read;
  if (first.parent.type !== "wait") return first;
  const later = yield* Stream.mergeAll(
    (["run.created", "run.updated"] as const).map((eventType) =>
      orchestrator.streamStoredEventsFrom({ threadId, afterSequence, eventType }),
    ),
    { concurrency: "unbounded" },
  ).pipe(
    Stream.mapEffect(() => read),
    Stream.filter((current) => current.parent.type !== "wait"),
    Stream.runHead,
    Effect.timeoutOption("10 minutes"),
  );
  return Option.getOrElse(Option.flatten(later), () => first);
});

/**
 * Starts one child task per assignment, all at once, under the run the user's message started.
 * Each result comes back into that thread as the child finishes.
 */
export const startDispatch = Effect.fn("ControllerDispatch.start")(function* (
  input: OrchestrationV2StartDispatchInput,
) {
  const fail = (detail: string) =>
    new OrchestrationV2StartDispatchError({ threadId: input.threadId, detail });
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { thread, parent } = yield* awaitParentRun(input.threadId, input.messageId).pipe(
    Effect.mapError(() => fail("Could not read this thread to start the agents.")),
  );
  if (parent.type !== "ready") {
    return yield* fail(
      "The lead turn ended before the agents could start. Send the message again.",
    );
  }
  const outcomes = yield* Effect.forEach(input.assignments, (assignment, index) =>
    threads
      .dispatch({
        type: "delegated_task.request",
        createdBy: "user",
        creationSource: "web",
        // Derived from the message, so a retried request cannot start the same task twice.
        commandId: CommandId.make(`controller:${input.messageId}:${index}`),
        parentThreadId: input.threadId,
        parentRunId: parent.run.id,
        parentNodeId: parent.rootNodeId,
        task: `${assignment.task}\n\n(One part of a message in thread ${input.threadId}. Read that thread with t3_thread_read only if this part depends on earlier messages.)`,
        title: assignment.title,
        modelSelection: assignment.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        completionWake: "always",
      })
      .pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(`${assignment.title}: ${error.message}`)),
      ),
  );
  const failures = outcomes.filter((outcome) => outcome !== null);
  return { started: outcomes.length - failures.length, failures };
});
