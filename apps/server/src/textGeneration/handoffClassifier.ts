import * as Effect from "effect/Effect";

import { askLocalGemma } from "./localGemma.ts";

/** For a message that names a local model in words no phrase covers. Unsure means no. */
export const classifyHandoff = Effect.fn("HandoffClassifier.classify")(function* (text: string) {
  const raw = yield* askLocalGemma({
    max_tokens: 600,
    messages: [
      {
        role: "system",
        content:
          'Decide whether the user is asking for their request to be carried out by their local (open-weight) model instead of the current assistant. Questions about local models, or work on code that uses them, are not that. Answer {"handoff": true} or {"handoff": false}.',
      },
      { role: "user", content: text },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "handoff",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["handoff"],
          properties: { handoff: { type: "boolean" } },
        },
      },
    },
  }).pipe(
    // The send waits on this, so a cold model is not worth waiting for.
    Effect.timeoutOption("8 seconds"),
  );
  return raw._tag === "Some" && /"handoff"\s*:\s*true/u.test(raw.value ?? "");
});
