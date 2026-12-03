import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

// "Logged" is a run that produced no result: nothing to review, so it sits last and uncounted.
const priority = { "Needs you": 0, Failed: 1, Done: 2, Running: 3, Logged: 4 };

export type UpdateStatus = keyof typeof priority;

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

/** Runs that ended with nothing waiting on the user. */
export const isFinishedUpdate = (entry: { status: UpdateStatus }) =>
  entry.status === "Done" || entry.status === "Logged";

export interface UpdateSeenBefore {
  key: string;
  at: number | undefined;
}

/** Marks entries seen, keeping what each was before so one undo restores them all. */
export function markUpdatesSeen(
  seen: Readonly<Record<string, number>>,
  entries: readonly { key: string; at: number }[],
) {
  return {
    seen: entries.reduce<Record<string, number>>(setUpdateSeen, { ...seen }),
    undo: entries.map(({ key }): UpdateSeenBefore => ({ key, at: seen[key] })),
  };
}

export function undoUpdatesSeen(
  seen: Readonly<Record<string, number>>,
  undo: readonly UpdateSeenBefore[],
) {
  return undo.reduce<Record<string, number>>(setUpdateSeen, { ...seen });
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
  // Recovery is only recorded when auto-resume or snooze is on; the failure class always is.
  const outOfUsage =
    !running &&
    ((thread.runtime?.status === "failed" && thread.runtime.lastErrorClass === "usage_limit") ||
      (thread.limitRecovery != null && thread.limitRecovery.runId === thread.latestRun?.runId));
  const stopped =
    thread.latestRun?.status === "interrupted" || thread.latestRun?.status === "cancelled";
  const status: Update["status"] = needsYou
    ? "Needs you"
    : outOfUsage
      ? "Logged"
      : failed
        ? "Failed"
        : running
          ? "Running"
          : stopped
            ? "Logged"
            : "Done";
  return [{ key, at, status, ref, thread }];
}

/** A message as one line of plain text: no code, tables, markup, or one-word section headings. */
export function plainMessage(text: string) {
  const lines = text
    .replace(/```[\s\S]*?(```|$)/g, "")
    .split("\n")
    // Table rows read as word salad once flattened.
    .filter((line) => !/^\s*\|/.test(line))
    .map((line) => ({
      heading: /^\s*#{1,6}\s/.test(line),
      text: line
        .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        // Emphasis only in pairs, so names like __init__.py and globs like *.ts survive.
        .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
        .replace(/(?<![\w*/])\*(?=[^\s*./])([^*]+?)(?<=\S)\*(?![\w*/])/g, "$1")
        .replaceAll("`", "")
        .trim(),
    }))
    .filter((line) => line.text && !/^[\s:-]+$/.test(line.text));
  const body = lines.filter((line) => !line.heading || line.text.split(/\s+/).length > 2);
  return (body.length ? body : lines)
    .map((line) => line.text)
    .join(" ")
    .replace(/\s+/g, " ");
}

export type UpdatesView = "cards" | "feed" | "inbox";

/** Earlier versions saved Feed as the default, so only a chosen Inbox outlives the move to Cards. */
export const migrateUpdatesView = (saved: string | undefined): UpdatesView =>
  saved === "inbox" ? "inbox" : "cards";

/** The first sentence and what follows it, for when there is no written summary. */
export function headlineAndPreview(text: string) {
  const plain = plainMessage(text);
  if (!plain && text.trim()) return { headline: "Code or a table.", preview: "" };
  const headline = (plain.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? plain).slice(0, 240);
  return { headline, preview: plain.slice(headline.length).trim().slice(0, 400) };
}

export function groupByProject<T extends { thread: { environmentId: string; projectId: string } }>(
  entries: readonly T[],
) {
  const groups = new Map<
    string,
    {
      key: string;
      environmentId: T["thread"]["environmentId"];
      projectId: T["thread"]["projectId"];
      entries: T[];
    }
  >();
  for (const entry of entries) {
    const { environmentId, projectId } = entry.thread;
    const key = `${environmentId}:${projectId}`;
    const group = groups.get(key);
    if (group) group.entries.push(entry);
    else groups.set(key, { key, environmentId, projectId, entries: [entry] });
  }
  return [...groups.values()];
}

// The newest finished runs get judged; older ones stay as they were.
const JUDGED_MAX = 20;

/** Finished runs to ask each environment about, newest first. */
export function runsToJudge(entries: ReturnType<typeof threadUpdate>) {
  const byEnvironment = new Map<EnvironmentId, Array<{ threadId: ThreadId; runId: RunId }>>();
  for (const entry of entries.toSorted((a, b) => b.at - a.at)) {
    const runId = entry.thread.latestRun?.runId;
    if (entry.status !== "Done" || runId === undefined) continue;
    const runs = byEnvironment.get(entry.ref.environmentId) ?? [];
    if (runs.length < JUDGED_MAX) runs.push({ threadId: entry.ref.threadId, runId });
    byEnvironment.set(entry.ref.environmentId, runs);
  }
  return [...byEnvironment];
}

export function applyLoggedVerdicts<T extends Update>(
  entries: readonly T[],
  logged: ReadonlySet<string>,
): T[] {
  return entries.map((entry) =>
    entry.status === "Done" && logged.has(entry.key) ? { ...entry, status: "Logged" } : entry,
  );
}
