import { OrchestratorMcpFailure, type OrchestratorMcpDispatchTasksInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { requestControllerDispatch } from "../textGeneration/controllerDispatch.ts";
import type * as McpInvocationContext from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

/** The agent side of controller dispatch: one local split, then an ordinary child per model. */
export const dispatchTasks = Effect.fn("DispatchTasks.dispatch")(function* (
  scope: McpInvocationContext.McpInvocationScope,
  input: OrchestratorMcpDispatchTasksInput,
) {
  const targets = input.targets.map((target) => ({
    ...target,
    id: `${target.providerInstanceId}/${target.model}`,
  }));
  const assignments = yield* requestControllerDispatch(
    input.prompt,
    targets.map(({ id }) => ({ id, label: id })),
  );
  if (assignments === null) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message:
        "The local controller gave no split, so nothing started. Check the targets are distinct and LM Studio serves Gemma on port 1111, or write each part yourself with delegate_task.",
    });
  }
  const service = yield* OrchestratorMcpService.OrchestratorMcpService;
  const tasks = yield* Effect.forEach(targets, ({ providerInstanceId, model }, index) => {
    const task = assignments[index]!.task;
    const started = { providerInstanceId, model, task };
    return service
      .delegateTask(scope, {
        task,
        title: model,
        target: { providerInstanceId, model },
        ...(input.clientRequestId === undefined
          ? {}
          : { clientRequestId: `${input.clientRequestId}:${index}` }),
      })
      .pipe(
        Effect.map(({ taskId, childThreadId }) => ({ ...started, taskId, childThreadId })),
        Effect.catch((error) =>
          Effect.succeed({ ...started, taskId: null, childThreadId: null, error: error.message }),
        ),
      );
  });
  return { tasks };
});
