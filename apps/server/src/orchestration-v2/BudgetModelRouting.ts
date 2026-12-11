import { isProviderAvailable, type ModelSelection, type ServerProvider } from "@t3tools/contracts";

export type BudgetWorkKind = "coding" | "research" | "extraction" | "hard";

type Budget = {
  readonly weekly: number;
  readonly session: number;
};

const labels = {
  claude: "Claude Sonnet",
  codex: "Sol",
  gemini: "Gemini 4 Neon",
  local: "local Gemma",
};
type Seat = keyof typeof labels;

export function pickBudgetModel<Candidate extends Budget>(
  kind: BudgetWorkKind,
  candidates: Partial<Record<Seat, Candidate>>,
) {
  const { claude, codex } = candidates;
  const claudeWeekly = claude?.weekly;
  const codexLimit =
    codex !== undefined && codex.session >= 50
      ? `Codex ${codex.session}% this session`
      : codex !== undefined && codex.weekly >= 75
        ? `Codex ${codex.weekly}% weekly`
        : undefined;
  const preferAlternatives = claude === undefined || claude.weekly >= 50 || claude.session >= 100;
  const alternatives: readonly Seat[] =
    kind === "coding" ? ["codex", "gemini"] : ["gemini", "codex"];
  const order: readonly Seat[] =
    preferAlternatives && !(kind === "coding" && (codex === undefined || codexLimit !== undefined))
      ? [...alternatives, "claude"]
      : ["claude", ...alternatives];

  for (const seat of kind === "extraction" ? (["local", ...order] as const) : order) {
    const candidate = candidates[seat];
    if (
      candidate === undefined ||
      candidate.weekly >= 100 ||
      candidate.session >= 100 ||
      (seat === "codex" && codexLimit !== undefined)
    )
      continue;

    const reason =
      seat === "local"
        ? "small extraction task"
        : seat === "claude" && codexLimit !== undefined
          ? codexLimit
          : claudeWeekly === undefined
            ? "Claude unavailable"
            : claude?.session === 100 && seat !== "claude"
              ? "Claude session limit reached"
              : `Claude ${claudeWeekly}% weekly`;
    const label = seat === "gemini" && kind === "hard" ? "Gemini 4 Carbon" : labels[seat];
    return { candidate, reason: `picked ${label}: ${reason}` };
  }
  return undefined;
}

const models = {
  claude: ["claudeAgent", "claude-sonnet-5-5"],
  codex: ["codex", "gpt-6.2-sol"],
  gemini: ["antigravity", "gemini-4-neon"],
  local: ["acpRegistry", "gemma-basic"],
} as const;

export function budgetCandidates(
  providers: readonly ServerProvider[],
  kind: BudgetWorkKind,
  now: number,
) {
  const candidates: Partial<Record<Seat, Budget & ModelSelection>> = {};
  for (const seat of Object.keys(models) as Seat[]) {
    const [driver, defaultModel] = models[seat];
    // Carbon drains the weekly Gemini quota fast, so only hard work gets it.
    const model = seat === "gemini" && kind === "hard" ? "gemini-4-carbon" : defaultModel;
    for (const provider of providers) {
      if (
        provider.driver !== driver ||
        !provider.enabled ||
        !provider.installed ||
        !isProviderAvailable(provider) ||
        provider.status === "error" ||
        provider.status === "disabled" ||
        provider.auth.status === "unauthenticated" ||
        !provider.models.some(({ slug }) => slug === model)
      )
        continue;

      const limits = provider.usageLimits;
      if (limits?.zeroSpendCap) continue;
      const carbonScoped =
        model === "gemini-4-carbon" &&
        limits?.windows.some(({ id }) => id.startsWith("gemini-carbon-"));
      const windows =
        limits?.windows.filter(
          (window) =>
            (carbonScoped
              ? window.id.startsWith("gemini-carbon-")
              : seat !== "gemini" || !/^gemini-(argon|carbon)-/.test(window.id)) &&
            (window.resetsAt === undefined || Date.parse(window.resetsAt) > now) &&
            (window.modelIds === undefined || window.modelIds.includes(model)),
        ) ?? [];
      const weekly = windows
        .filter(({ kind }) => kind === "weekly")
        .map(({ usedPercent }) => usedPercent);
      const session = windows
        .filter(({ kind }) => kind === "session")
        .map(({ usedPercent }) => usedPercent);
      if (seat === "codex" && (weekly.length === 0 || session.length === 0)) continue;
      const candidate = {
        instanceId: provider.instanceId,
        model,
        weekly: Math.max(0, ...weekly),
        session: Math.max(0, ...session),
      };
      const eligible = (budget: Budget) =>
        seat === "codex"
          ? budget.weekly < 75 && budget.session < 50
          : budget.weekly < 100 && budget.session < 100;
      const current = candidates[seat];
      if (
        current === undefined ||
        (eligible(candidate) !== eligible(current)
          ? eligible(candidate)
          : Math.max(candidate.weekly, candidate.session) <
            Math.max(current.weekly, current.session))
      ) {
        candidates[seat] = candidate;
      }
    }
  }
  return candidates;
}
