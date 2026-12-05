/** The picker's stars and the model used last, kept in the extension. */
import type { ModelSelection } from "@t3tools/contracts";
import { useEffect, useState } from "react";

export interface ModelPrefs {
  readonly last?: ModelSelection;
  /** True pins a model and false unpins one from the short list. */
  readonly stars: Readonly<Record<string, boolean>>;
}

const KEY = "modelPrefs";
const NONE: ModelPrefs = { stars: {} };

export const loadModelPrefs = async () =>
  ((await chrome.storage.local.get(KEY))[KEY] as ModelPrefs | undefined) ?? NONE;

const change = async (edit: (prefs: ModelPrefs) => ModelPrefs) =>
  chrome.storage.local.set({ [KEY]: edit(await loadModelPrefs()) });

export const rememberModel = (last: ModelSelection) => change((prefs) => ({ ...prefs, last }));

export const setStar = (key: string, pinned: boolean) =>
  change((prefs) => ({ ...prefs, stars: { ...prefs.stars, [key]: pinned } }));

export function useModelPrefs() {
  const [prefs, setPrefs] = useState(NONE);
  useEffect(() => {
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const next = area === "local" ? changes[KEY]?.newValue : undefined;
      if (next) setPrefs(next as ModelPrefs);
    };
    chrome.storage.onChanged.addListener(changed);
    void loadModelPrefs().then(setPrefs);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);
  return prefs;
}
