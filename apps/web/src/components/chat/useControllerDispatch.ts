import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, MessageId, ModelSelection, ThreadId } from "@t3tools/contracts";

import { orchestrationEnvironment } from "../../state/orchestration";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { controllerHint, controllerRows, controllerTargets } from "./controllerDispatch.logic";
import { openControllerPreview } from "./controllerPreviewStore";

/** Splits a message that names several models, shows the split, and starts one child each. */
export function useControllerDispatch() {
  const planDispatch = useAtomCommand(orchestrationEnvironment.planDispatch, {
    reportFailure: false,
  });
  const startDispatch = useAtomCommand(orchestrationEnvironment.startDispatch, {
    reportFailure: false,
  });

  return async (input: {
    readonly environmentId: EnvironmentId;
    readonly prompt: string;
    readonly targets: ReturnType<typeof controllerTargets>;
    /** The agent that stays in this chat and posts the results. */
    readonly lead: ModelSelection;
  }) => {
    const { environmentId, targets } = input;
    const outcome = await openControllerPreview(
      planDispatch({
        environmentId,
        input: {
          prompt: input.prompt,
          targets: targets.map(({ id, label }) => ({ id, label })),
        },
      }).then((result) =>
        result._tag === "Success" ? controllerRows(targets, result.value.assignments) : null,
      ),
    );
    if (outcome.type !== "send") {
      if (outcome.type === "unavailable") {
        toastManager.add({
          type: "warning",
          title: "Local model unavailable",
          description: "Nothing was split. The message goes out the usual way.",
        });
      }
      return outcome;
    }
    const { rows } = outcome;
    const reportFailure = (description: string) =>
      toastManager.add({ type: "error", title: "Some agents did not start", description });
    return {
      type: "send" as const,
      dispatch: { lead: input.lead, hint: controllerHint(rows) },
      start: async (threadId: ThreadId, messageId: MessageId) => {
        const result = await startDispatch({
          environmentId,
          input: {
            threadId,
            messageId,
            assignments: rows.map((row) => ({
              modelSelection: row.modelSelection,
              title: row.label,
              task: row.task.trim(),
            })),
          },
        });
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          reportFailure(error instanceof Error ? error.message : "Send the message again.");
        } else if (result.value.failures.length > 0) {
          reportFailure(result.value.failures.join("\n"));
        }
      },
    };
  };
}
