import { type ModelSelection, ProviderInstanceId, type ServerConfig } from "@t3tools/contracts";

export interface ModelChoice {
  readonly key: string;
  readonly label: string;
  readonly selection: ModelSelection;
}

const keyOf = (instanceId: string, model: string) => `${instanceId}\n${model}`;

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
        .map((model) => ({
          key: keyOf(provider.instanceId, model.slug),
          label: `${provider.displayName ?? provider.instanceId}: ${model.name}`,
          selection: {
            instanceId: ProviderInstanceId.make(provider.instanceId),
            model: model.slug,
          },
        })),
    );
}

export const selectionKey = (selection: ModelSelection) =>
  keyOf(selection.instanceId, selection.model);

export const defaultSelection = (config: ServerConfig | null) =>
  config?.settings.defaultModelSelection ?? modelChoices(config)[0]?.selection ?? null;

export function ModelPicker(props: {
  readonly config: ServerConfig | null;
  readonly value: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const choices = modelChoices(props.config);
  const key = props.value ? selectionKey(props.value) : "";
  return (
    <select
      aria-label="Agent and model"
      value={key}
      onChange={(event) => {
        const chosen = choices.find((choice) => choice.key === event.target.value);
        if (chosen) props.onChange(chosen.selection);
      }}
    >
      {props.value && !choices.some((choice) => choice.key === key) && (
        <option value={key}>{props.value.model} (not available)</option>
      )}
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  );
}
