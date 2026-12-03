import type { ModelSelection, OrchestrationV2Run, TaskTier } from "@t3tools/contracts";
import { create } from "zustand";

import type { ProviderInstanceEntry } from "../../providerInstances";

/** Channels the user switched to notes; in memory, so a reload returns to the last agent. */
export const useComposerNoteModeStore = create<{
  readonly noteThreadKeys: Readonly<Record<string, true>>;
  readonly toggle: (threadKey: string) => void;
}>((set) => ({
  noteThreadKeys: {},
  toggle: (threadKey) =>
    set(({ noteThreadKeys }) => {
      if (!noteThreadKeys[threadKey])
        return { noteThreadKeys: { ...noteThreadKeys, [threadKey]: true } };
      const { [threadKey]: _removed, ...rest } = noteThreadKeys;
      return { noteThreadKeys: rest };
    }),
}));

/** Agents the user picked for a channel from the composer; in memory, like note mode. */
export const useComposerAgentPickStore = create<{
  readonly picks: Readonly<Record<string, ModelSelection>>;
  readonly set: (threadKey: string, pick: ModelSelection | null) => void;
}>((set) => ({
  picks: {},
  set: (threadKey, pick) =>
    set(({ picks }) => {
      if (pick) return { picks: { ...picks, [threadKey]: pick } };
      const { [threadKey]: _removed, ...rest } = picks;
      return { picks: rest };
    }),
}));

/** What each later agent in an @all group is sent; the request itself reaches it through the handoff. */
export const GROUP_TURN_TEXT =
  "↳ Your turn in the group: do the part of the message above meant for you, if any, and answer building on the earlier replies.";

/** Folds the short group-turn messages into the message they follow, so the queue shows it once. */
export function foldGroupTurns<T extends { readonly text: string }>(
  items: ReadonlyArray<T>,
): ReadonlyArray<T & { readonly followers: number }> {
  const folded: Array<T & { followers: number }> = [];
  for (const item of items) {
    const previous = folded.at(-1);
    if (item.text === GROUP_TURN_TEXT && previous) previous.followers += 1;
    else folded.push({ ...item, followers: 0 });
  }
  return folded;
}

export const TEAM_HINT =
  "(Team: this is a task. Claude leads: splits it into parts, runs them on the agents at the same time, and merges the results.)";

export const COUNCIL_HINT =
  "(Council: answer in turn and respond to the earlier answers. Claude speaks last and sums up what the group decided.)";

/** In a council, Claude answers last so it can sum up what the others said. */
export function claudeLast<T extends { readonly modelSelection: ModelSelection }>(
  targets: ReadonlyArray<T>,
  isClaude: (selection: ModelSelection) => boolean,
): ReadonlyArray<T> {
  return [
    ...targets.filter((target) => !isClaude(target.modelSelection)),
    ...targets.filter((target) => isClaude(target.modelSelection)),
  ];
}

type RunOutcome = Pick<OrchestrationV2Run, "ordinal" | "modelSelection"> &
  Partial<Pick<OrchestrationV2Run, "status">>;

const sameSelection = (a: ModelSelection, b: ModelSelection) =>
  a.instanceId === b.instanceId && a.model === b.model;

/** A selection whose run failed in this thread and has not completed a run since, e.g. a model the provider rejects. */
export function isFailedSelection(runs: ReadonlyArray<RunOutcome>, selection: ModelSelection) {
  let failedAt = -1;
  let completedAt = -1;
  for (const run of runs) {
    if (!sameSelection(run.modelSelection, selection)) continue;
    if (run.status === "failed") failedAt = Math.max(failedAt, run.ordinal);
    else if (run.status === "completed") completedAt = Math.max(completedAt, run.ordinal);
  }
  return failedAt > completedAt;
}

/** The selection of the thread's latest run that didn't fail and whose selection isn't failing. */
export function lastWorkingSelection(runs: ReadonlyArray<RunOutcome>): ModelSelection | null {
  let latest: RunOutcome | null = null;
  for (const run of runs) {
    if (run.status === "failed" || isFailedSelection(runs, run.modelSelection)) continue;
    if (latest === null || run.ordinal > latest.ordinal) latest = run;
  }
  return latest?.modelSelection ?? null;
}

/**
 * Who a message without an @mention goes to, unless the user switched to notes (null posts a
 * note): the agent the user picked, else a clear topic picks its paid agent, a follow-up stays with the agent of the channel's last run that didn't fail, and
 * anything else goes to the general pick (Opus). A pick or topic whose model just failed in this
 * thread is skipped, so a rejected model doesn't fail every retry.
 */
export function resolveLastAgentSelection(input: {
  readonly runs: ReadonlyArray<RunOutcome>;
  readonly noteMode: boolean;
  readonly isRoutable: (selection: ModelSelection) => boolean;
  readonly route: AutoRoute;
  readonly pick: ModelSelection | null;
  /** Prepaid-credit agents (OpenRouter through OpenCode) answer only when picked or @mentioned. */
  readonly isPrepaid?: (selection: ModelSelection) => boolean;
  /** Whether the last agent may keep the conversation without being asked, e.g. usage to spare. */
  readonly canContinue?: (selection: ModelSelection) => boolean;
}): ModelSelection | null {
  if (input.noteMode) return null;
  const usable = (selection: ModelSelection | null): selection is ModelSelection =>
    selection !== null && input.isRoutable(selection) && !isFailedSelection(input.runs, selection);
  if (usable(input.pick)) return input.pick;
  const topic = input.route.topic?.selection ?? null;
  if (usable(topic)) return topic;
  const latest = lastWorkingSelection(input.runs);
  if (
    usable(latest) &&
    (input.canContinue === undefined || input.canContinue(latest)) &&
    (input.isPrepaid === undefined || !input.isPrepaid(latest))
  )
    return latest;
  // When the general route is a model that failed here, or shares a provider with one that did
  // (a plan that rejects one large model tends to reject its siblings), stay with the last agent
  // that worked, even if it is low on usage: a chat that can't continue is worse.
  const general = input.route.general;
  const suspect =
    general !== null &&
    input.runs.some(
      (run) =>
        run.modelSelection.instanceId === general.instanceId &&
        isFailedSelection(input.runs, run.modelSelection),
    );
  if (suspect && usable(latest) && (input.isPrepaid === undefined || !input.isPrepaid(latest)))
    return latest;
  // Otherwise the last resort even when it failed too: a visible failure beats silently posting notes.
  return general;
}

type RouteEntry = Pick<ProviderInstanceEntry, "instanceId" | "driverKind" | "isAvailable"> & {
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly isDefault?: boolean | undefined;
  }>;
};

export interface AutoRoute {
  readonly topic: { readonly reason: string; readonly selection: ModelSelection } | null;
  readonly general: ModelSelection | null;
}

// "Gemini, what do you think?", "hey Claude …", "ask ChatGPT …": the caller picks who answers.
const addressed = (names: string) =>
  new RegExp(
    `^\\W*(?:(?:hey|hi|ok|okay|yo|so)\\W+)?(?:${names})\\b|\\bask (?:${names})\\b|\\b(?:${names}),`,
    "i",
  );

// Antigravity rejects its larger models on some plans, which fails the run; Flash is always accepted.
const GEMINI_FLASH = /flash/i;

const NAMED_AGENTS = [
  { label: "Claude", driver: "claudeAgent", model: /opus/i, names: addressed("claude|opus") },
  { label: "Gemini", driver: "antigravity", model: GEMINI_FLASH, names: addressed("gemini") },
  { label: "ChatGPT", driver: "codex", model: /\bsol\b/i, names: addressed("chat ?gpt|gpt|codex") },
] as const;

const TOPIC_ROUTES: ReadonlyArray<{
  readonly reason: string;
  readonly driver: string;
  readonly model: RegExp | null;
  readonly matches: (prompt: string) => boolean;
}> = [
  {
    reason: "code",
    driver: "codex",
    // A lighter model than Codex's default, so a $20 ChatGPT plan lasts.
    model: /\bsol\b/i,
    matches: (prompt) =>
      prompt.includes("```") ||
      /\b(code|bug|fix|error|refactor|implement|function|tests?|compile|build|deploy|repo|commit|script|typescript|python)\b/i.test(
        prompt,
      ),
  },
  {
    reason: "research",
    driver: "antigravity",
    model: GEMINI_FLASH,
    matches: (prompt) =>
      /\b(research|latest|news|search|look up|find out|compare|sources|papers?|summari[sz]e)\b/i.test(
        prompt,
      ),
  },
];

const pickModel = (
  entries: ReadonlyArray<RouteEntry>,
  driver: string | ((entry: RouteEntry) => boolean),
  model: RegExp | null,
) => {
  const matches = typeof driver === "string" ? (e: RouteEntry) => e.driverKind === driver : driver;
  const entry = entries.find((candidate) => matches(candidate) && candidate.isAvailable);
  const slug =
    (model ? entry?.models.find((candidate) => model.test(candidate.slug)) : undefined) ??
    entry?.models.find((candidate) => candidate.isDefault) ??
    entry?.models[0];
  return entry && slug ? { instanceId: entry.instanceId, model: slug.slug } : null;
};

export interface NamedDispatch {
  /** Claude, who hands the jobs out and reports back. */
  readonly lead: ModelSelection;
  readonly hint: string;
}

/**
 * A message that gives jobs to several agents by name ("Gemini, look into X. ChatGPT, fix Y.")
 * goes to Claude, who starts each named agent in its own chat at the same time and posts each
 * answer back here as it finishes.
 */
export function namedDispatch(
  prompt: string,
  entries: ReadonlyArray<RouteEntry>,
): NamedDispatch | null {
  const named = NAMED_AGENTS.filter((agent) => agent.names.test(prompt)).flatMap((agent) => {
    const selection = pickModel(entries, agent.driver, agent.model);
    return selection ? [{ label: agent.label, driver: agent.driver, selection }] : [];
  });
  const lead = pickModel(entries, "claudeAgent", /opus/i);
  if (named.length < 2 || !lead) return null;
  const targets = named
    .filter((agent) => agent.driver !== "claudeAgent")
    .map(
      (agent) =>
        `${agent.label} {providerInstanceId:"${agent.selection.instanceId}", model:"${agent.selection.model}"}`,
    )
    .join(", ");
  return {
    lead,
    hint: `(Run these at the same time: give each named agent only its own job with one delegate_task call each, targets ${targets}. Do any job meant for you yourself meanwhile. Say in one line who is on what. As each one finishes, post its answer here starting with its name.)`,
  };
}

const OPEN_MODEL = /deepseek.*flash.*free/i;
const NEMOTRON_FREE = /nemotron.*ultra.*free/i;

// Strongest reasoning first, then the cheap agents that can take several parts at once.
const TEAM_POOL: ReadonlyArray<{
  readonly label: string;
  readonly role: string;
  readonly matches: (entry: RouteEntry) => boolean;
  readonly model: RegExp | null;
}> = [
  {
    label: "ChatGPT Sol",
    role: "deep reasoning, design, hard bugs; limited usage, one part",
    matches: (entry) => entry.driverKind === "codex",
    model: /\bsol\b/i,
  },
  {
    label: "Claude Sonnet",
    role: "solid coding parts",
    matches: (entry) => entry.driverKind === "claudeAgent",
    model: /sonnet/i,
  },
  {
    label: "Gemini Flash",
    role: "fast and cheap: research, reading, bulk parts; several at once",
    matches: (entry) => entry.driverKind === "antigravity",
    model: /flash/i,
  },
  {
    label: "Open model",
    role: "free and fast; default for non-private drafts, bulk and repetitive parts, several at once; never private code or research (free hosted models may train on prompts)",
    // Only the benchmarked fast free model: the other free ones are slow and time out.
    matches: (entry) =>
      /opencode/i.test(entry.instanceId) && entry.models.some((m) => OPEN_MODEL.test(m.slug)),
    model: OPEN_MODEL,
  },
];

/**
 * A Team task goes to Claude alone, who splits it and runs the parts on the agents at the same
 * time, instead of each agent waiting its turn in the channel.
 */
export function teamDispatch(
  prompt: string,
  entries: ReadonlyArray<RouteEntry>,
): NamedDispatch | null {
  const lead = pickModel(entries, "claudeAgent", /opus/i);
  if (!prompt.includes(TEAM_HINT) || !lead) return null;
  const crew = TEAM_POOL.flatMap((agent) => {
    const selection = pickModel(entries, agent.matches, agent.model);
    return selection
      ? [
          `${agent.label} (${agent.role}) {providerInstanceId:"${selection.instanceId}", model:"${selection.model}"}`,
        ]
      : [];
  });
  return {
    lead,
    hint: `(Run this as parallel work, not turns. Split it into independent parts and start them all at once, one delegate_task call per part, waiting for none. Agents: ${crew.join("; ")}. Give cheap agents the bulk and as many parts as fit; keep Sol for the hardest part. Pure reading, summarizing and extraction go to local_ask FIRST if you have it; check its result. Coordinate and do any part that needs this conversation yourself. Say in one line who is on what, post each result here as it lands starting with its name, then merge them into one answer with next steps.)`,
  };
}

const TIER_ROUTES: ReadonlyArray<{
  readonly tier: TaskTier;
  readonly reason: string;
  readonly matches: (entry: RouteEntry) => boolean;
  readonly model: RegExp;
}> = [
  {
    tier: "trivial",
    reason: "quick task",
    matches: (entry) => entry.models.some((m) => m.slug === "gemma-basic"),
    model: /^gemma-basic$/,
  },
  {
    tier: "small_code",
    reason: "small code change",
    matches: (entry) => entry.models.some((m) => NEMOTRON_FREE.test(m.slug)),
    model: NEMOTRON_FREE,
  },
  {
    tier: "normal",
    reason: "everyday task",
    matches: (entry) =>
      entry.driverKind === "claudeAgent" && entry.models.some((m) => /sonnet/i.test(m.slug)),
    model: /sonnet/i,
  },
  {
    tier: "hard",
    reason: "hard task",
    matches: (entry) =>
      entry.driverKind === "claudeAgent" && entry.models.some((m) => /opus/i.test(m.slug)),
    model: /opus/i,
  },
];

/**
 * A new chat's route once the local model has sized the task. An agent asked for by name still
 * wins; a tier with no model available moves up to the next one.
 */
export function withTaskTier(
  route: AutoRoute,
  tier: TaskTier | null,
  entries: ReadonlyArray<RouteEntry>,
): AutoRoute {
  if (tier === null || route.topic?.reason.startsWith("asked for")) return route;
  const from = TIER_ROUTES.findIndex((candidate) => candidate.tier === tier);
  for (const candidate of TIER_ROUTES.slice(from)) {
    const selection = pickModel(entries, candidate.matches, candidate.model);
    if (selection) return { ...route, topic: { reason: candidate.reason, selection } };
  }
  return route;
}

/** Picks an agent from what the message says, so the user doesn't have to @ one each time. */
export function autoRoute(
  prompt: string,
  entries: ReadonlyArray<RouteEntry>,
  fallback: ModelSelection,
): AutoRoute {
  let topic: AutoRoute["topic"] = null;
  const named = NAMED_AGENTS.find((agent) => agent.names.test(prompt));
  const namedSelection = named ? pickModel(entries, named.driver, named.model) : null;
  if (named && namedSelection) {
    return {
      topic: { reason: `asked for ${named.label}`, selection: namedSelection },
      general: generalRoute(entries, fallback),
    };
  }
  for (const route of TOPIC_ROUTES) {
    if (!route.matches(prompt)) continue;
    const selection = pickModel(entries, route.driver, route.model);
    if (selection) {
      topic = { reason: route.reason, selection };
      break;
    }
  }
  return { topic, general: generalRoute(entries, fallback) };
}

const generalRoute = (entries: ReadonlyArray<RouteEntry>, fallback: ModelSelection) =>
  pickModel(entries, "claudeAgent", /opus/i) ??
  (entries.some((entry) => entry.instanceId === fallback.instanceId && entry.isAvailable)
    ? (flashOn(entries, fallback) ?? fallback)
    : null);

/** The thread's Antigravity instance on a Flash model, never its default large one. */
const flashOn = (entries: ReadonlyArray<RouteEntry>, fallback: ModelSelection) => {
  const entry = entries.find(
    (candidate) =>
      candidate.instanceId === fallback.instanceId &&
      candidate.driverKind === "antigravity" &&
      candidate.isAvailable,
  );
  const flash = entry?.models.find((model) => GEMINI_FLASH.test(model.slug));
  return entry && flash ? { instanceId: entry.instanceId, model: flash.slug } : null;
};
