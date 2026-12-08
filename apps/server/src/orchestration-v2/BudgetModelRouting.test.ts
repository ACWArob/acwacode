import { describe, expect, it } from "vite-plus/test";

import { pickBudgetModel } from "./BudgetModelRouting.ts";

const claude = { model: "sonnet", weekly: 52, session: 20 };
const codex = { model: "sol", weekly: 14, session: 30 };
const gemini = { model: "carbon", weekly: 5, session: 5 };
const local = { model: "gemma", weekly: 0, session: 0 };

describe("pickBudgetModel", () => {
  it.each([
    ["coding", { claude, codex, gemini, local }, "sol"],
    ["research", { claude, codex, gemini, local }, "carbon"],
    ["extraction", { claude, codex, gemini, local }, "gemma"],
    ["extraction", { claude, codex, gemini }, "carbon"],
    ["coding", { claude, codex: { ...codex, weekly: 75 }, gemini }, "sonnet"],
    ["coding", { claude, codex: { ...codex, session: 50 } }, "sonnet"],
    ["research", { claude, codex, gemini: { ...gemini, weekly: 100 } }, "sol"],
    ["coding", { claude: { ...claude, weekly: 49 }, codex }, "sonnet"],
    ["coding", { claude: { ...claude, session: 100 }, codex }, "sol"],
    ["coding", {}, undefined],
  ] as const)("routes %s with %j to %s", (kind, candidates, model) => {
    expect(pickBudgetModel(kind, candidates)?.candidate.model).toBe(model);
  });

  it("shows the budget that caused the switch", () => {
    expect(pickBudgetModel("coding", { claude, codex })?.reason).toBe(
      "picked Sol: Claude 52% weekly",
    );
  });
});
