import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { budgetCandidates, pickBudgetModel } from "./BudgetModelRouting.ts";

const claude = { model: "sonnet", weekly: 52, session: 20 };
const codex = { model: "sol", weekly: 14, session: 30 };
const gemini = { model: "gemini", weekly: 5, session: 5 };
const local = { model: "gemma", weekly: 0, session: 0 };

describe("pickBudgetModel", () => {
  it.each([
    ["coding", { claude, codex, gemini, local }, "sol"],
    ["research", { claude, codex, gemini, local }, "gemini"],
    ["hard", { claude, codex, gemini, local }, "gemini"],
    ["extraction", { claude, codex, gemini, local }, "gemma"],
    ["extraction", { claude, codex, gemini }, "gemini"],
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

describe("budgetCandidates", () => {
  const window = (id: string, usedPercent: number) => ({ id, kind: "weekly", usedPercent });
  const antigravity = {
    driver: "antigravity",
    instanceId: "antigravity",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "gemini-4-neon" }, { slug: "gemini-4-carbon" }],
    usageLimits: {
      windows: [
        window("gemini-weekly", 10),
        window("gemini-argon-wtu-weekly", 100),
        window("gemini-carbon-wtu-weekly", 100),
      ],
    },
  } as unknown as ServerProvider;

  it.each([
    ["coding", "gemini-4-neon", 10],
    ["research", "gemini-4-neon", 10],
    ["extraction", "gemini-4-neon", 10],
    ["hard", "gemini-4-carbon", 100],
  ] as const)("offers %s work %s with its own quota", (kind, model, weekly) => {
    expect(budgetCandidates([antigravity], kind, 0).gemini).toMatchObject({ model, weekly });
  });
});
