import type { OrchestrationV2ShellThreadStatus } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const KEEP_WORKING_MESSAGE =
  "Continue. Keep going until the task is done; stop only if you need my approval.";
/** Sent once per thread when its last message reads as finished: the agent itself says what is left. */
export const KEEP_WORKING_PROBE_MESSAGE =
  "Check this task against what I asked for. If anything is left, do it now and keep going until it is done. If nothing is left, reply with only: DONE";
/** The probe for "then take the next task": a finished agent picks follow-on work itself. */
export const KEEP_WORKING_NEXT_MESSAGE =
  "Check this task against what I asked for. If anything is left, do it now and keep going until it is done. If nothing is left, pick the single most useful next or adjacent task for this project from its plan, notes and open items, say in one line what you picked and why, then do it. Do not start anything that sends, buys, deletes or needs my approval. If there is truly nothing worth doing, reply with only: DONE";
export const KEEP_WORKING_INTERVAL_MS = 2 * 60_000;
/** Nudges one thread gets per session, so an agent that loops can't burn credits. */
export const KEEP_WORKING_NUDGE_CAP = 6;
export const KEEP_WORKING_WINDOW_HOURS = [3, 5, 8] as const;
export const KEEP_WORKING_DURATION_HOURS = [1, 3] as const;

export type KeepWorkingVerdict = "continue" | "done" | "waiting";
/** Reads the agent's last message, e.g. with a local model, in place of the built-in heuristic. */
export type KeepWorkingClassifier = (text: string) => Promise<KeepWorkingVerdict>;
export type KeepWorkingSkipReason =
  | "unstarted"
  | "busy"
  | "waiting"
  | "failed"
  | "stopped"
  | "capped"
  | "judged";

export interface KeepWorkingThreadState {
  /** The thread's run status; null when it never ran. */
  readonly status: OrchestrationV2ShellThreadStatus | null;
  readonly latestRunId: string | null;
  /** A pending approval, question, guest message or proposed plan, in the thread or a subagent. */
  readonly needsUser: boolean;
  readonly hasBackgroundWork: boolean;
  readonly stopRequested: boolean;
  readonly nudges: number;
  /** The run this session already decided about, so one run is read and nudged at most once. */
  readonly judgedRunId: string | null;
  /** Whether this session already asked the agent if anything is left. */
  readonly probed?: boolean | undefined;
}

const LIVE_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** Why a thread is left alone before its last message is even read; null when it may be nudged. */
export function keepWorkingSkipReason(
  thread: KeepWorkingThreadState,
): KeepWorkingSkipReason | null {
  if (thread.needsUser) return "waiting";
  if (thread.status === null || thread.latestRunId === null) return "unstarted";
  if (LIVE_STATUSES.has(thread.status) || thread.hasBackgroundWork) return "busy";
  if (thread.status === "failed") return "failed";
  if (thread.stopRequested || (thread.status !== "completed" && thread.status !== "idle"))
    return "stopped";
  if (thread.nudges >= KEEP_WORKING_NUDGE_CAP) return "capped";
  if (thread.judgedRunId === thread.latestRunId) return "judged";
  return null;
}

const NEEDS_USER =
  /\b(?:(?:need|needs|require|requires|waiting (?:for|on)|await(?:ing)?|pending)\s+(?:your|the user'?s?|user)\s+(?:approval|permission|confirmation|input|decision|go-ahead|answer|review|sign-?off)|(?:approval|permission|confirmation)\s+(?:is\s+)?(?:needed|required)|please\s+(?:confirm|approve|advise|choose|decide)|let me know (?:which|whether|if you(?:'d| would) like|how you(?:'d| would) like|what you(?:'d| would) like)|(?:do|would) you (?:want|like) me to|should i\b|shall i\b|which (?:option|approach|one) (?:do|would) you)/i;
const UNCHECKED_TODO = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]/m;
const NOTHING_LEFT =
  /\b(?:no|nothing|none|zero)\s+(?:\w+\s+){0,2}(?:remaining|left|outstanding)\b|\bnothing (?:else|more) (?:to do|remains)\b/gi;
const WORK_LEFT =
  /\b(?:next steps?|i(?:'ll| will) (?:continue|proceed|keep going|pick up|move on)|(?:i'll|i will|let me) (?:now|next)\b|remaining|still (?:need|needs|have|has) to|still to do|left to do|not (?:yet )?(?:done|finished|complete|implemented)|to be continued|in progress|todo)\b/i;

const withoutCode = (text: string) =>
  text.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`\n]*`/g, " ");

/** The cheap read of an agent's last message: did it stop with work left, finish, or ask the user? */
export function classifyStopText(text: string): KeepWorkingVerdict {
  const prose = withoutCode(text).trim();
  if (prose.length === 0) return "done";
  const lastLine = prose.split("\n").findLast((line) => line.trim().length > 0) ?? "";
  if (/\?["')\]*_\s]*$/.test(lastLine) || NEEDS_USER.test(prose)) return "waiting";
  if (UNCHECKED_TODO.test(prose)) return "continue";
  return WORK_LEFT.test(prose.replace(NOTHING_LEFT, " ")) ? "continue" : "done";
}

export interface KeepWorkingDecision {
  readonly nudge: boolean;
  readonly reason: KeepWorkingSkipReason | KeepWorkingVerdict | "probe";
}

/**
 * Whether to send the keep-working message. The state checks always run first, so a classifier
 * can never nudge a thread that is busy, failed, capped, or waiting on the user; a classifier that
 * throws falls back to the heuristic.
 */
export async function decideNudge(input: {
  readonly thread: KeepWorkingThreadState;
  /** The latest run's last assistant message; null when it wrote none. */
  readonly lastAssistantText: string | null;
  readonly classify?: KeepWorkingClassifier | undefined;
}): Promise<KeepWorkingDecision> {
  const skip = keepWorkingSkipReason(input.thread);
  if (skip !== null) return { nudge: false, reason: skip };
  const text = input.lastAssistantText;
  if (text === null) return { nudge: false, reason: "done" };
  const verdict =
    input.classify === undefined
      ? classifyStopText(text)
      : await input.classify(text).catch(() => classifyStopText(text));
  // To the keyword check a summary reads as finished even when work is left, so each thread is
  // asked once. A real classifier's "done" is trusted.
  if (
    input.classify === undefined &&
    verdict === "done" &&
    input.thread.probed !== true &&
    !/^\W*done\W*$/i.test(text)
  )
    return { nudge: true, reason: "probe" };
  return { nudge: verdict === "continue", reason: verdict };
}

/** The text of the run's final assistant message, if it wrote one. */
export function lastAssistantText(
  messages: ReadonlyArray<{
    readonly role: string;
    readonly text: string;
    readonly runId: string | null;
    readonly streaming: boolean;
  }>,
  runId: string,
): string | null {
  const message = messages.findLast(
    (candidate) =>
      candidate.runId === runId &&
      candidate.role === "assistant" &&
      !candidate.streaming &&
      candidate.text.trim().length > 0,
  );
  return message?.text ?? null;
}

export const KeepWorkingSession = Schema.Struct({
  endsAt: Schema.Number,
  windowHours: Schema.Number,
  /** Finished agents pick a follow-on task instead of stopping. */
  nextTask: Schema.optional(Schema.Boolean),
  threads: Schema.Record(
    Schema.String,
    Schema.Struct({
      nudges: Schema.Number,
      judgedRunId: Schema.NullOr(Schema.String),
      probed: Schema.optional(Schema.Boolean),
      note: Schema.optional(Schema.String),
    }),
  ),
});
export type KeepWorkingSession = typeof KeepWorkingSession.Type;

/** The keys of the threads that were active within the window, most recent first. */
export function selectKeepWorkingThreads(
  threads: ReadonlyArray<{ readonly key: string; readonly lastActiveAt: number | null }>,
  windowHours: number,
  now: number,
): ReadonlyArray<string> {
  const since = now - windowHours * 3_600_000;
  return threads
    .flatMap((thread) =>
      thread.lastActiveAt !== null && thread.lastActiveAt >= since
        ? [{ key: thread.key, lastActiveAt: thread.lastActiveAt }]
        : [],
    )
    .toSorted((a, b) => b.lastActiveAt - a.lastActiveAt)
    .map((thread) => thread.key);
}

/** The latest of the given ISO times, as epoch milliseconds. */
export function latestTime(times: ReadonlyArray<string | null | undefined>): number | null {
  let latest: number | null = null;
  for (const time of times) {
    const parsed = Date.parse(time ?? "");
    if (Number.isFinite(parsed) && (latest === null || parsed > latest)) latest = parsed;
  }
  return latest;
}

export type KeepWorkingEndChoice =
  | { readonly kind: "hours"; readonly hours: number }
  | { readonly kind: "clock"; readonly time: string };

/** When the session ends; a clock time (local "HH:MM") that already passed today means tomorrow. */
export function resolveKeepWorkingEnd(choice: KeepWorkingEndChoice, now: Date): number | null {
  if (choice.kind === "hours") return now.getTime() + choice.hours * 3_600_000;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(choice.time);
  if (!match) return null;
  const end = new Date(now);
  end.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
  return end.getTime();
}

export function startKeepWorkingSession(
  threadKeys: ReadonlyArray<string>,
  windowHours: number,
  endsAt: number,
  nextTask = false,
): KeepWorkingSession {
  return {
    endsAt,
    windowHours,
    nextTask,
    threads: Object.fromEntries(threadKeys.map((key) => [key, { nudges: 0, judgedRunId: null }])),
  };
}

const NOTES: Record<KeepWorkingDecision["reason"], string> = {
  continue: "told to continue",
  probe: "asked what is left",
  done: "finished",
  waiting: "waiting on you",
  busy: "working",
  failed: "last run failed",
  stopped: "stopped by you",
  capped: "nudge limit reached",
  unstarted: "never ran",
  judged: "",
};

/** What the status list says about a thread after a decision; empty keeps the previous note. */
const keepWorkingNote = (reason: KeepWorkingDecision["reason"]): string => NOTES[reason];

/** Records the decision made about a thread's run; a nudge also counts against the cap. */
export function recordKeepWorkingRun(
  session: KeepWorkingSession,
  key: string,
  runId: string,
  decision: KeepWorkingDecision,
): KeepWorkingSession {
  const thread = session.threads[key];
  if (thread === undefined) return session;
  return {
    ...session,
    threads: {
      ...session.threads,
      [key]: {
        nudges: thread.nudges + (decision.nudge ? 1 : 0),
        judgedRunId: runId,
        probed: thread.probed === true || decision.reason === "probe",
        note: keepWorkingNote(decision.reason) || thread.note,
      },
    },
  };
}

/** Notes why a thread was left alone this round without marking its run as decided. */
export function noteKeepWorkingSkip(
  session: KeepWorkingSession,
  key: string,
  reason: KeepWorkingSkipReason,
): KeepWorkingSession {
  const thread = session.threads[key];
  const note = keepWorkingNote(reason);
  if (thread === undefined || note === "" || thread.note === note) return session;
  return { ...session, threads: { ...session.threads, [key]: { ...thread, note } } };
}

export function keepWorkingNudgeTotal(session: KeepWorkingSession): number {
  return Object.values(session.threads).reduce((total, thread) => total + thread.nudges, 0);
}
