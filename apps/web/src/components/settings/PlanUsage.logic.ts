import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  SpareReset,
} from "@t3tools/contracts";

// The same limits as `codex-budget`: the rest of each window is kept for the user.
export const AGENT_SESSION_LIMIT = 50;
export const AGENT_WEEKLY_LIMIT = 75;
const WARN_WEEKLY_OVER = 80;
const WARN_WITHIN_MS = 48 * 60 * 60 * 1000;

export function codexWindows(limits: ServerProviderUsageLimits | null) {
  return {
    session: limits?.windows.find((window) => window.kind === "session"),
    weekly: limits?.windows.find((window) => window.kind === "weekly"),
  };
}

/** Unknown usage means stop, as it does in `codex-budget`. */
export function agentsMayUseCodex(limits: ServerProviderUsageLimits | null): boolean {
  const { session, weekly } = codexWindows(limits);
  if (!session || !weekly) return false;
  return session.usedPercent < AGENT_SESSION_LIMIT && weekly.usedPercent < AGENT_WEEKLY_LIMIT;
}

/** The window rolled over after the last Codex run, so its percentage is out of date. */
export function windowHasReset(window: ServerProviderUsageWindow, nowMs: number): boolean {
  return window.resetsAt !== undefined && Date.parse(window.resetsAt) <= nowMs;
}

/** The spare reset about to be wasted while the weekly window is nearly spent. */
export function expiringSpareReset(
  spareResets: ReadonlyArray<SpareReset>,
  limits: ServerProviderUsageLimits | null,
  nowMs: number,
): { readonly reset: SpareReset; readonly hoursLeft: number } | null {
  const { weekly } = codexWindows(limits);
  if (!weekly || weekly.usedPercent <= WARN_WEEKLY_OVER || windowHasReset(weekly, nowMs)) {
    return null;
  }
  let soonest: { reset: SpareReset; msLeft: number } | null = null;
  for (const reset of spareResets) {
    if (reset.expiresAt === undefined) continue;
    const msLeft = Date.parse(reset.expiresAt) - nowMs;
    if (msLeft <= 0 || msLeft > WARN_WITHIN_MS) continue;
    if (soonest === null || msLeft < soonest.msLeft) soonest = { reset, msLeft };
  }
  if (soonest === null) return null;
  return { reset: soonest.reset, hoursLeft: Math.max(1, Math.floor(soonest.msLeft / 3_600_000)) };
}

export function formatResetTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** `datetime-local` inputs read and write wall-clock time without a zone. */
export function toDateTimeInput(iso: string | undefined): string {
  if (iso === undefined) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** `null` clears the expiry. */
export function fromDateTimeInput(value: string): string | null {
  const date = new Date(value);
  return value === "" || Number.isNaN(date.getTime()) ? null : date.toISOString();
}
