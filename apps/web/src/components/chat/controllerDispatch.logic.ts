import type { PromptProviderRoutingResult } from "@t3tools/client-runtime/composer-model-mentions";
import type { ModelSelection } from "@t3tools/contracts";

export interface ControllerRow {
  readonly id: string;
  readonly label: string;
  readonly modelSelection: ModelSelection;
  readonly task: string;
}

/** The server keeps an equal start, so council mode leaves a split message alone. */
const HINT_START = "(kotrai split this message";
const MAX_TARGETS = 8;

export function controllerTargets(mentions: ReadonlyArray<PromptProviderRoutingResult>) {
  const targets = mentions
    .filter((mention) => mention.switchedByMention)
    .slice(0, MAX_TARGETS)
    .map(({ modelSelection, matchedTargetLabel }) => ({
      id: `${modelSelection.instanceId}/${modelSelection.model}`,
      label: matchedTargetLabel ?? modelSelection.model,
      modelSelection,
    }));
  return targets.length < 2 ? [] : targets;
}

/** Joins the controller's tasks to the targets; null unless every target got one. */
export function controllerRows(
  targets: ReturnType<typeof controllerTargets>,
  assignments: ReadonlyArray<{ readonly targetId: string; readonly task: string }> | null,
): ReadonlyArray<ControllerRow> | null {
  if (assignments === null) return null;
  const rows = targets.flatMap((target) => {
    const task = assignments.find((assignment) => assignment.targetId === target.id)?.task;
    return task === undefined ? [] : [{ ...target, task }];
  });
  return rows.length === targets.length ? rows : null;
}

export function controllerHint(rows: ReadonlyArray<ControllerRow>): string {
  const names = rows.map((row) => row.label).join(", ");
  return `${HINT_START} and is starting one agent per part: ${names}. Do not do those parts or start more agents. Say in one line who is on what, then end your turn. Each result arrives here as it finishes: post it starting with the agent's name.)`;
}
