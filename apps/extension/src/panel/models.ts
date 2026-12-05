/** The agents the panel can pick, and which of them can drive the browser. */
import { type ModelSelection, ProviderInstanceId, type ServerConfig } from "@t3tools/contracts";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { isChatOnlyModel } from "@t3tools/shared/chatOnlyModel";

export interface ModelChoice {
  readonly key: string;
  /** The provider's own name for it, route and all. */
  readonly name: string;
  /** A short name, without that route. */
  readonly label: string;
  /** That route, such as "OpenRouter", for telling two of one name apart. */
  readonly source: string | undefined;
  readonly provider: string;
  readonly driver: string;
  readonly iconUrl: string | undefined;
  readonly selection: ModelSelection;
  readonly chatOnly: boolean;
  readonly free: boolean;
  /** Runs on this computer. */
  readonly local: boolean;
  /** Installed is not enough: the provider is signed in and working. */
  readonly working: boolean;
}

export const CHAT_ONLY_GROUP = "Chat only, no browser control";

export const selectionKey = (selection: ModelSelection) =>
  `${selection.instanceId}\n${selection.model}`;

interface ShortListEntry {
  readonly name: string;
  /** The first one a provider has is the one listed. */
  readonly slugs: ReadonlyArray<string>;
  readonly driver?: string;
  readonly instanceId?: string;
  readonly free?: boolean;
}

/** What the picker lists before anything is pinned or unpinned. */
const SHORT_LIST: ReadonlyArray<ShortListEntry> = [
  { name: "Claude Sonnet 5.5", slugs: ["claude-sonnet-5-5"], driver: "claudeAgent" },
  { name: "Claude Opus 5.5", slugs: ["claude-opus-5-5"], driver: "claudeAgent" },
  { name: "Claude Haiku 5.5", slugs: ["claude-haiku-5-5"], driver: "claudeAgent" },
  { name: "Codex GPT-6.2 Sol", slugs: ["gpt-6.2-sol"], instanceId: "codex" },
  { name: "Local agent (tools)", slugs: ["local-agent"] },
  { name: "DeepSeek V4.1 Flash", slugs: ["opencode/deepseek-v4.1-flash-free"], free: true },
  { name: "Groq gpt-oss-120b", slugs: ["groq/openai/gpt-oss-120b"], free: true },
  {
    name: "Nemotron 3.5 Super",
    slugs: ["openrouter/nvidia/nemotron-3.5-super-vl:free", "opencode/nemotron-3.5-super-vl-free"],
    free: true,
  },
];

const listedAs = (entry: ShortListEntry, instanceId: string, driver: string, slug: string) =>
  entry.slugs.includes(slug) &&
  (entry.driver ?? driver) === driver &&
  (entry.instanceId ?? instanceId) === instanceId;

/** "OpenRouter / DeepSeek V4.1 Flash (free)" is DeepSeek V4.1 Flash, by way of OpenRouter. */
function shortName(name: string, free: boolean) {
  const slash = name.indexOf(" / ");
  const rest = slash < 0 ? name : name.slice(slash + 3);
  const bare = free ? rest.replace(/\s*\(free\)|\s+free$/i, "") : rest;
  return {
    label: bare.replace(/^(GPT-[\d.]+)-/, "$1 ").trim(),
    source: slash < 0 ? undefined : name.slice(0, slash),
  };
}

/** Every model of every provider that can run now. */
export function modelChoices(config: ServerConfig | null): Array<ModelChoice> {
  return (config?.providers ?? [])
    .filter(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        provider.status !== "disabled" &&
        provider.availability !== "unavailable",
    )
    .flatMap((provider) =>
      provider.models
        .filter((model) => !model.isLegacy)
        .map((model) => {
          const selection = {
            instanceId: ProviderInstanceId.make(provider.instanceId),
            model: model.slug,
          };
          const listed = SHORT_LIST.find((entry) =>
            listedAs(entry, provider.instanceId, provider.driver, model.slug),
          );
          const free = listed?.free === true || /[:-]free$/.test(model.slug);
          const local =
            provider.instanceId === "localChat" || /^(lmstudio|ollama)\//.test(model.slug);
          const named = shortName(model.name, free);
          const group =
            provider.instanceId === "localChat"
              ? "Local"
              : (provider.displayName ?? provider.instanceId);
          return {
            key: selectionKey(selection),
            name: model.name,
            label: listed?.name ?? named.label,
            source: named.source === group ? undefined : named.source,
            provider: group,
            driver: provider.driver,
            iconUrl: provider.iconUrl,
            selection,
            chatOnly: isChatOnlyModel(model.slug),
            free,
            local,
            working: provider.status !== "error" && provider.auth?.status !== "unauthenticated",
          };
        }),
    );
}

/** Claude, Codex, what runs here, then everything else. */
export const providerRank = (choice: ModelChoice) =>
  choice.driver === "claudeAgent"
    ? 0
    : choice.selection.instanceId === "codex"
      ? 1
      : choice.selection.instanceId === "localChat"
        ? 2
        : 3;

export function byProvider(choices: ReadonlyArray<ModelChoice>) {
  const groups = new Map<string, Array<ModelChoice>>();
  for (const choice of choices.toSorted(
    (left, right) => providerRank(left) - providerRank(right),
  )) {
    const group = groups.get(choice.provider);
    if (group) group.push(choice);
    else groups.set(choice.provider, [choice]);
  }
  return [...groups].map(([label, grouped]) => ({ label, choices: grouped }));
}

/** The keys of the pinned models: the short list, as the stars have changed it. */
export function pinnedKeys(
  choices: ReadonlyArray<ModelChoice>,
  stars: Readonly<Record<string, boolean>>,
): ReadonlySet<string> {
  const defaults = SHORT_LIST.flatMap((entry) => {
    const found = entry.slugs.flatMap((slug) =>
      choices.filter(
        (choice) =>
          choice.selection.model === slug &&
          listedAs(entry, choice.selection.instanceId, choice.driver, slug),
      ),
    )[0];
    return found ? [found.key] : [];
  });
  const added = choices.filter((choice) => stars[choice.key] === true).map((choice) => choice.key);
  return new Set([...defaults, ...added].filter((key) => stars[key] !== false));
}

/** The pinned models in short-list order, then what else was pinned; the chosen one always shows. */
export function shortList(
  choices: ReadonlyArray<ModelChoice>,
  pinned: ReadonlySet<string>,
  chosen: string,
) {
  const order = [...pinned];
  const at = (choice: ModelChoice) => {
    const index = order.indexOf(choice.key);
    return index < 0 ? order.length : index;
  };
  return byProvider(
    choices
      .filter((choice) => pinned.has(choice.key) || choice.key === chosen)
      .toSorted((left, right) => at(left) - at(right)),
  );
}

const MAX_FOUND = 40;

export const searchModels = (
  choices: ReadonlyArray<ModelChoice>,
  pinned: ReadonlySet<string>,
  query: string,
) =>
  rankModelPickerSearch(choices, query, (choice) => ({
    driverKind: choice.driver,
    providerDisplayName: choice.provider,
    name: choice.label,
    shortName: choice.selection.model,
    ...(choice.source ? { subProvider: choice.source } : {}),
    isFavorite: pinned.has(choice.key),
  })).slice(0, MAX_FOUND);

/** The model a composer starts on: the one used last while it can still do the job. */
export function startingSelection(
  config: ServerConfig | null,
  last: ModelSelection | undefined,
  needsBrowser = false,
): ModelSelection | null {
  const used = last && modelChoices(config).find((choice) => choice.key === selectionKey(last));
  return used && used.working && !(needsBrowser && used.chatOnly)
    ? used.selection
    : defaultSelection(config);
}

/** One group per provider, Claude first, then everything that can only talk. */
export function modelGroups(config: ServerConfig | null) {
  const groups = new Map<string, Array<ModelChoice>>();
  const talkers: Array<ModelChoice> = [];
  const choices = modelChoices(config).toSorted(
    (left, right) => Number(right.driver === "claudeAgent") - Number(left.driver === "claudeAgent"),
  );
  for (const choice of choices) {
    if (choice.chatOnly) talkers.push(choice);
    else groups.set(choice.provider, [...(groups.get(choice.provider) ?? []), choice]);
  }
  if (talkers.length > 0) groups.set(CHAT_ONLY_GROUP, talkers);
  return [...groups].map(([label, grouped]) => ({ label, choices: grouped }));
}

/** Claude Sonnet, which drives the browser; failing that, any other working model that can. */
export function defaultSelection(config: ServerConfig | null): ModelSelection | null {
  const capable = modelChoices(config).filter((choice) => !choice.chatOnly);
  const working = capable.filter((choice) => choice.working);
  const able = working.length > 0 ? working : capable;
  const claude = able.filter((choice) => choice.driver === "claudeAgent");
  const configured = config?.settings.defaultModelSelection;
  const choice =
    claude.find((each) => each.selection.model === "claude-sonnet-5-5") ??
    claude.find((each) => each.selection.model.includes("sonnet")) ??
    able.find((each) => configured && each.key === selectionKey(configured)) ??
    able[0];
  return choice?.selection ?? null;
}

/** Why a task or plan lane cannot start on this model, or null when it can. */
export const browserProblem = (selection: ModelSelection) =>
  isChatOnlyModel(selection.model)
    ? `${selection.model} is chat only and cannot control the browser. Pick another agent.`
    : null;
