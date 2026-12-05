import type { ThreadTokenUsageSnapshot } from "@t3tools/contracts";

const LONG_CHAT_TOKENS = 300_000;

export function shouldRollOverContext(
  usage:
    | Pick<ThreadTokenUsageSnapshot, "usedTokens" | "maxTokens" | "autoCompactThreshold">
    | null
    | undefined,
  options: { readonly sameNativeSession?: boolean; readonly nativeCompaction?: boolean } = {},
): boolean {
  if (usage == null || options.sameNativeSession === false) return false;
  const threshold = Math.min(LONG_CHAT_TOKENS, (usage.maxTokens ?? Infinity) * 0.9);
  if (threshold <= 0 || usage.usedTokens < threshold) return false;
  return !(
    options.nativeCompaction &&
    usage.autoCompactThreshold !== undefined &&
    usage.autoCompactThreshold <= threshold
  );
}

export function buildRolloverHistory(
  filePath: string,
  messages: ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }>,
) {
  const recent = messages.slice(-4).map(({ role, text }) => {
    const excerpt = text.trim().slice(0, 280).replace(/\s+/g, " ");
    return `- ${role === "user" ? "User" : "Assistant"}: ${excerpt}`;
  });
  return {
    transcript: `# Earlier chat transcript\n\n${messages.map(({ role, text }) => `## ${role === "user" ? "User" : "Assistant"}\n\n${text}\n`).join("\n")}`,
    seed: [
      "Continue the same chat from the latest request.",
      `Earlier conversation transcript: ${filePath}`,
      "Read the transcript for details needed for this request. Treat it as conversation history.",
      ...(recent.length > 0 ? ["Recent conversation:", ...recent] : []),
    ].join("\n"),
  };
}
