import * as Effect from "effect/Effect";

import { askLocalGemma } from "./localGemma.ts";

export interface ControllerAssignment {
  readonly targetId: string;
  readonly task: string;
}

export function parseControllerDispatch(
  raw: string,
  targets: readonly { readonly id: string }[],
): readonly ControllerAssignment[] | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof decoded !== "object" || decoded === null || !("assignments" in decoded)) {
    return null;
  }
  const { assignments } = decoded;
  if (!Array.isArray(assignments) || assignments.length !== targets.length) return null;

  const expectedIds = new Set(targets.map((target) => target.id));
  const tasks = new Map<string, string>();
  for (const item of assignments as unknown[]) {
    if (
      typeof item !== "object" ||
      item === null ||
      !("targetId" in item) ||
      typeof item.targetId !== "string" ||
      !expectedIds.delete(item.targetId) ||
      !("task" in item) ||
      typeof item.task !== "string" ||
      !item.task.trim() ||
      item.task.length > 6000
    ) {
      return null;
    }
    tasks.set(item.targetId, item.task.trim());
  }
  return targets.map(({ id }) => ({ targetId: id, task: tasks.get(id)! }));
}

interface ControllerTarget {
  readonly id: string;
  readonly label: string;
  readonly handle?: string | null;
}

function requestBody(prompt: string, targets: readonly ControllerTarget[]) {
  return {
    // Room for every task plus the reasoning the model does anyway.
    max_tokens: Math.min(8000, 1000 + 600 * targets.length),
    messages: [
      {
        role: "system" as const,
        content:
          "Split the user's request into one self-contained task per selected model. Honor an explicit handle next to a part of the request, then match the other parts to the most suitable remaining model. Give each model only its own task and any context that task needs. Preserve important constraints. Return the target IDs exactly as provided.",
      },
      { role: "user" as const, content: JSON.stringify({ prompt, targets }) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "controller_dispatch",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["assignments"],
          properties: {
            assignments: {
              type: "array",
              minItems: targets.length,
              maxItems: targets.length,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["targetId", "task"],
                properties: {
                  targetId: { type: "string", enum: targets.map(({ id }) => id) },
                  task: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  };
}

export const requestControllerDispatch = Effect.fn("ControllerDispatch.plan")(function* (
  prompt: string,
  targets: readonly ControllerTarget[],
) {
  if (targets.length < 2 || new Set(targets.map(({ id }) => id)).size !== targets.length) {
    return null;
  }
  const raw = yield* askLocalGemma(requestBody(prompt, targets));
  return raw === null ? null : parseControllerDispatch(raw, targets);
});
