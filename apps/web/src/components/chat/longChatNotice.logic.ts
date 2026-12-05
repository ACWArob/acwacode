import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export function savedContextPath(
  item: Pick<Extract<OrchestrationV2TurnItem, { type: "handoff" }>, "title" | "summary">,
): string | null {
  if (item.title !== "Earlier context saved") return null;
  const path = item.summary;
  return path && /^(?:[/\\]|[a-z]:[/\\]).*[/\\]\.kotrai[/\\]history[/\\][^/\\]+\.md$/i.test(path)
    ? path
    : null;
}
