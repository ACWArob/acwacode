import { formatComposerProviderMention } from "@t3tools/client-runtime/composer-model-mentions";
import type { ProviderInstanceId } from "@t3tools/contracts";

import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";

/** The user's own local model: a ready provider they added as a local ACP command. */
export function findLocalModelEntry(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ProviderInstanceEntry | null {
  return (
    entries.find((entry) => entry.localCommand === true && isProviderInstancePickerReady(entry)) ??
    null
  );
}

/**
 * The user's words, unchanged, addressed to the local model. The mention goes last because the
 * last mention in a prompt decides who answers, so an earlier @claude in the text can't win.
 */
export function buildAskLocalPrompt(instanceId: ProviderInstanceId, text: string): string {
  return `${text.trimEnd()}\n\n${formatComposerProviderMention(instanceId)}`;
}
