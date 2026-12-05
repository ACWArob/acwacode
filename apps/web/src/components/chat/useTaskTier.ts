import type { EnvironmentId, TaskTier } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";

import { orchestrationEnvironment } from "../../state/orchestration";
import { useAtomCommand } from "../../state/use-atom-command";

const MIN_CHARS = 12;
const PAUSE_MS = 800;

/** The local model's read of a new chat's draft, refreshed when typing pauses. */
export function useTaskTier(input: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  /** Null when something already decides who answers. */
  readonly draft: string | null;
}): TaskTier | null {
  const classify = useAtomCommand(orchestrationEnvironment.classifyTask, { reportFailure: false });
  const [read, setRead] = useState<{
    threadKey: string;
    text: string;
    tier: TaskTier | null;
  } | null>(null);
  const text = input.draft?.trim() ?? "";
  const active = text.length >= MIN_CHARS && !text.startsWith("/");
  const ask = useEffectEvent(async (prompt: string, threadKey: string, isStale: () => boolean) => {
    const result = await classify({
      environmentId: input.environmentId,
      input: { prompt: prompt.slice(0, 4000) },
    });
    if (result._tag === "Success" && !isStale()) {
      setRead({ threadKey, text: prompt, tier: result.value.tier });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once typing pauses
  useEffect(() => {
    if (!active) return;
    let stale = false;
    const timer = setTimeout(() => void ask(text, input.threadKey, () => stale), PAUSE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [active, text, input.threadKey]);

  // Typing on keeps the last read; different text must be read again.
  return active && read?.threadKey === input.threadKey && text.startsWith(read.text)
    ? read.tier
    : null;
}
