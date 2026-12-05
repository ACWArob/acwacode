import type { ModelSelection, ServerConfig } from "@t3tools/contracts";

import { CHAT_ONLY_GROUP, modelGroups, selectionKey } from "./models.ts";
import { Select } from "./ui.tsx";

export function ModelPicker(props: {
  readonly config: ServerConfig | null;
  readonly value: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
  /** Tasks and lanes act in the browser, so chat-only models cannot be picked for them. */
  readonly needsBrowser?: boolean;
}) {
  const groups = modelGroups(props.config);
  const choices = groups.flatMap((group) => group.choices);
  const key = props.value ? selectionKey(props.value) : "";
  return (
    <Select
      aria-label="Agent and model"
      value={key}
      onChange={(event) => {
        const chosen = choices.find((choice) => choice.key === event.target.value);
        if (chosen) props.onChange(chosen.selection);
      }}
    >
      {!props.value && <option value="">No agent available</option>}
      {props.value && !choices.some((choice) => choice.key === key) && (
        <option value={key}>{props.value.model} (not available)</option>
      )}
      {groups.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.choices.map((choice) => (
            <option
              key={choice.key}
              value={choice.key}
              disabled={props.needsBrowser && choice.chatOnly}
            >
              {choice.label}
              {group.label === CHAT_ONLY_GROUP ? " · chat only" : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}
