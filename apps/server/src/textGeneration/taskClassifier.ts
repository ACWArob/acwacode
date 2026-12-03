import type { TaskTier } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { askLocalGemma } from "./localGemma.ts";

const TIERS: ReadonlyArray<TaskTier> = ["trivial", "small_code", "normal", "hard"];

/** The tier in the classifier's answer, or null when it gave none. */
function parseTaskTier(raw: string | null): TaskTier | null {
  const named = /"tier"\s*:\s*"([a-z_]+)"/u.exec(raw ?? "")?.[1];
  return TIERS.find((tier) => tier === named) ?? null;
}

/** How hard a new chat's first message is, judged by the local model. */
export const classifyTask = Effect.fn("TaskClassifier.classify")(function* (prompt: string) {
  const raw = yield* askLocalGemma({
    max_tokens: 600,
    messages: [
      {
        role: "system",
        content:
          'Classify the task by how capable a model it needs. "trivial": a quick fact, rewrite, translation or summary. "small_code": a small, well-specified code change or script. "normal": ordinary multi-step work. "hard": architecture, a subtle bug, a large change, or high stakes. Answer {"tier": "..."}.',
      },
      { role: "user", content: prompt.slice(0, 4000) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "task_tier",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["tier"],
          properties: { tier: { type: "string", enum: TIERS } },
        },
      },
    },
  });
  return parseTaskTier(raw);
});
