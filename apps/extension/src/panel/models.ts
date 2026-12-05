/** The agents the panel can pick, and which of them can drive the browser. */
import { type ModelSelection, ProviderInstanceId, type ServerConfig } from "@t3tools/contracts";
import { isChatOnlyModel } from "@t3tools/shared/chatOnlyModel";

export interface ModelChoice {
  readonly key: string;
  readonly label: string;
  readonly provider: string;
  readonly driver: string;
  readonly selection: ModelSelection;
  readonly chatOnly: boolean;
  /** Installed is not enough: the provider is signed in and working. */
  readonly working: boolean;
}

export const CHAT_ONLY_GROUP = "Chat only, no browser control";

export const selectionKey = (selection: ModelSelection) =>
  `${selection.instanceId}\n${selection.model}`;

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
          return {
            key: selectionKey(selection),
            label: model.name,
            provider: provider.displayName ?? provider.instanceId,
            driver: provider.driver,
            selection,
            chatOnly: isChatOnlyModel(model.slug),
            working: provider.status !== "error" && provider.auth?.status !== "unauthenticated",
          };
        }),
    );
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
