import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

const priority = { "Needs you": 0, Failed: 1, Done: 2, Running: 3 };

interface Update {
  key: string;
  at: number;
  status: keyof typeof priority;
}

export function orderUpdates<T extends Update>(
  entries: readonly T[],
  seen: Readonly<Record<string, number>>,
): T[] {
  return entries
    .filter((entry) => entry.at > (seen[entry.key] ?? 0))
    .sort((a, b) => priority[a.status] - priority[b.status] || b.at - a.at);
}

export function setUpdateSeen(
  seen: Readonly<Record<string, number>>,
  entry: { key: string; at: number | undefined },
) {
  const next = { ...seen };
  if (entry.at === undefined) delete next[entry.key];
  else next[entry.key] = entry.at;
  return next;
}

export function threadUpdate(
  thread: EnvironmentThreadShell,
  localVisits: Readonly<Record<string, string>>,
) {
  if (thread.archivedAt || thread.deletedAt) return [];
  const needsYou = thread.hasPendingApprovals || thread.hasPendingUserInput;
  const running = threadRuntimeIsActive(thread.runtime);
  const failed =
    thread.runtime?.status === "failed" || (!running && thread.latestRun?.status === "failed");
  if (!needsYou && !thread.latestRun && !running && !failed) return [];
  const at = Date.parse(thread.updatedAt);
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  const key = scopedThreadKey(ref);
  const visited = thread.lastVisitedAt === undefined ? localVisits[key] : thread.lastVisitedAt;
  if (at <= Date.parse(visited ?? "")) return [];
  const status: Update["status"] = needsYou
    ? "Needs you"
    : failed
      ? "Failed"
      : running
        ? "Running"
        : "Done";
  return [{ key, at, status, ref, thread }];
}

export function firstUpdateSentence(text: string): string {
  const plain = text
    .trim()
    .replace(/^[#>*\s-]+/, "")
    .replaceAll(/[`*_]/g, "");
  return (
    plain.match(/^[^\n]*?[.!?](?=\s|$)/)?.[0].slice(0, 240) ??
    plain.split("\n", 1)[0]!.slice(0, 240)
  );
}
