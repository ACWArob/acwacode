import type { ThreadTokenUsageSnapshot } from "@t3tools/contracts";

export function shouldRollOverContext(
  usage: Pick<ThreadTokenUsageSnapshot, "usedTokens" | "maxTokens"> | null | undefined,
): boolean {
  return usage?.maxTokens !== undefined && usage.usedTokens >= usage.maxTokens * 0.9;
}
