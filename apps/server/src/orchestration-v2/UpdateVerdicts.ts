import type { OrchestrationV2FindLoggedRunsInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/**
 * Which of these ended runs left the request undone: a limit, a skipped part, or only a
 * constraint to report. Anything that can't be judged counts as done, so nothing is hidden.
 */
export const findLoggedRuns = Effect.fn("UpdateVerdicts.findLoggedRuns")(function* (
  input: OrchestrationV2FindLoggedRunsInput,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const generators = yield* TextGenerators.TextGenerators;
  const judged = yield* Effect.forEach(
    input.runs,
    ({ threadId, runId }) =>
      threads
        .getThreadRecords(threadId, ["messages"], {
          messageRoles: ["assistant"],
          messageRunIds: [runId],
        })
        .pipe(
          Effect.flatMap((records) => {
            const answer = records.messages.findLast((message) => message.text.trim() !== "");
            return answer === undefined
              ? Effect.succeed(false)
              : generators.isNonResult(answer.text);
          }),
          Effect.orElseSucceed(() => false),
          Effect.map((logged) => (logged ? threadId : null)),
        ),
    { concurrency: 2 },
  );
  return { threadIds: judged.filter((threadId) => threadId !== null) };
});
