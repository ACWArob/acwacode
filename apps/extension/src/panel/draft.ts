/**
 * Drafts: a task list or a plan an agent proposes in a chat, which the user edits and starts.
 * Reading a draft starts nothing; `startDraft` is the only way from here to a running agent.
 */
import type {
  AgentBrowserStartTaskInput,
  BrowserPlan,
  ModelSelection,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { ownershipProblems } from "@t3tools/shared/browserOwnership";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  browserProblem,
  defaultSelection,
  modelChoices,
  modelGroups,
  providerRank,
} from "./models.ts";

export type DraftKind = "plan" | "tasks";

export const DRAFT_LABELS: Record<DraftKind, string> = { plan: "Make a plan", tasks: "Make tasks" };

export interface DraftRow {
  readonly id: string;
  readonly name: string;
  /** Null means the default agent. */
  readonly modelSelection: ModelSelection | null;
  readonly instructions: string;
  /** As typed: separated by commas, spaces or new lines. Plans only. */
  readonly owns: string;
  readonly note?: string | undefined;
}

export interface Draft {
  readonly id: string;
  readonly kind: DraftKind;
  readonly name: string;
  readonly rows: ReadonlyArray<DraftRow>;
}

export const ownsList = (owns: string) => owns.split(/[,\s]+/).filter(Boolean);

export const emptyRow = (): DraftRow => ({
  id: crypto.randomUUID(),
  name: "",
  modelSelection: null,
  instructions: "",
  owns: "",
});

export const emptyPlan = (): Draft => ({
  id: crypto.randomUUID(),
  kind: "plan",
  name: "New plan",
  rows: [],
});

export const planToDraft = (plan: BrowserPlan): Draft => ({
  id: plan.id,
  kind: "plan",
  name: plan.name,
  rows: plan.lanes.map((lane) => ({ ...lane, owns: lane.owns.join(", ") })),
});

const MAX_ROWS = 20;
const AGENTS_PER_PROVIDER = 3;
const MAX_AGENTS = 15;

const agentId = (selection: ModelSelection) => `${selection.instanceId}/${selection.model}`;

/** The agents a drafting agent may name: a few per provider, none of them chat only. */
export function agentList(config: ServerConfig | null) {
  const fallback = defaultSelection(config);
  const listed = modelGroups(config)
    .flatMap((group) =>
      group.choices
        .filter((choice) => !choice.chatOnly && choice.working)
        .slice(0, AGENTS_PER_PROVIDER),
    )
    .slice(0, MAX_AGENTS)
    .map((choice) => `${agentId(choice.selection)} (${choice.label})`);
  const usual = modelChoices(config).find(
    (choice) => fallback && agentId(choice.selection) === agentId(fallback),
  );
  const others = listed.length > 0 ? ` one of: ${listed.join("; ")}` : " its id";
  return `Every row runs on ${usual?.label ?? "Claude Sonnet"} unless you add "agent" to it. Add that only if I asked for a particular agent, with${others}.`;
}

const FORMAT: Record<DraftKind, string> = {
  plan: '```kotrai-draft\n{"kind":"plan","name":"Short name","rows":[{"name":"Lane name","does":"What this agent does","sites":["example.com"]}]}\n```\nEach row is a lane with its own agent, all running at once. "sites" are the domains only that lane may use; no two lanes may share one.',
  tasks:
    '```kotrai-draft\n{"kind":"tasks","name":"Short name","rows":[{"name":"Task name","does":"What this agent does"}]}\n```\nEach row is a separate task with its own agent; none may depend on another.',
};

const ROWS = "Each agent starts knowing only its row, so put every detail and link it needs there.";

/** Added to a message sent with "Make a plan" or "Make tasks". */
export const draftBriefing = (kind: DraftKind, agents: string) =>
  `(Sent from the kotrai Chrome panel. Draft only: ${kind}. Do not carry any of it out and use no tools; nothing runs until I press Start on the draft. Reply with one short sentence, then exactly one block like this:\n${FORMAT[kind]}\n${ROWS} ${agents})`;

/** Part of a new chat's briefing, so the agent offers a draft for a job that needs several agents. */
export const proposeNote = (agents: string) =>
  `Before you do anything, check whether a message of mine clearly describes a big multi-step job: several separate jobs, the same job repeated over several items (such as applying to five internships), or research across several sites. If it does, do not start it and use no tools, even though I worded it as a request. Offer a draft instead, which I edit and start myself: one short sentence, then one block like this:\n${FORMAT.plan}\nFor jobs that need no sites of their own, use "kind":"tasks" and leave "sites" out. ${ROWS} ${agents}`;

const Proposed = Schema.fromJsonString(
  Schema.Struct({
    kind: Schema.Literals(["plan", "tasks"]),
    name: Schema.optional(Schema.String),
    rows: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        does: Schema.String,
        agent: Schema.optional(Schema.NullOr(Schema.String)),
        sites: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      }),
    ),
  }),
);
export type ProposedDraft = typeof Proposed.Type;
const decodeProposed = Schema.decodeUnknownOption(Proposed);

const OPEN = /```kotrai-draft[^\n]*\n/;
const CLOSE = /\n[ \t]*```[ \t]*(?:\n|$)/;

export type DraftReply =
  | { readonly type: "none" }
  /** The block is still being written. */
  | { readonly type: "open"; readonly before: string }
  | { readonly type: "unreadable" }
  | {
      readonly type: "draft";
      readonly before: string;
      readonly after: string;
      readonly proposed: ProposedDraft;
    };

/** An agent's reply, with its draft block set apart. */
export function readDraft(text: string): DraftReply {
  const open = OPEN.exec(text);
  if (open === null) return { type: "none" };
  const before = text.slice(0, open.index).trim();
  const body = text.slice(open.index + open[0].length);
  const close = CLOSE.exec(body);
  if (close === null) return { type: "open", before };
  const proposed = decodeProposed(body.slice(0, close.index));
  if (Option.isNone(proposed) || proposed.value.rows.length === 0) return { type: "unreadable" };
  const after = body.slice(close.index + close[0].length).trim();
  return { type: "draft", before, after, proposed: proposed.value };
}

export function draftFrom(proposed: ProposedDraft, id: string, config: ServerConfig | null): Draft {
  const choices = modelChoices(config);
  const find = (agent: string) => {
    const wanted = agent.trim().toLowerCase();
    return (
      choices.find((choice) => agentId(choice.selection).toLowerCase() === wanted) ??
      choices.find((choice) => choice.selection.model.toLowerCase() === wanted) ??
      choices.find((choice) => choice.name.toLowerCase() === wanted) ??
      // A short name never reaches a paid route; among the rest, free and then direct ones win.
      choices
        .filter(
          (choice) => choice.label.toLowerCase() === wanted && (choice.free || !choice.source),
        )
        .toSorted(
          (left, right) =>
            Number(right.free) - Number(left.free) || providerRank(left) - providerRank(right),
        )[0]
    );
  };
  return {
    id,
    kind: proposed.kind,
    name: proposed.name?.trim() || (proposed.kind === "plan" ? "New plan" : "Tasks"),
    rows: proposed.rows.slice(0, MAX_ROWS).map((row, index) => {
      const asked = row.agent?.trim();
      const found = asked ? find(asked) : undefined;
      return {
        id: `${id}:${index}`,
        name: row.name.trim(),
        modelSelection: found?.selection ?? null,
        instructions: row.does.trim(),
        owns: (row.sites ?? []).join(", "),
        note:
          asked && !found ? `“${asked}” is not available, so this uses the default.` : undefined,
      };
    }),
  };
}

const rowName = (draft: Draft, row: DraftRow, index: number) =>
  row.name.trim() || `${draft.kind === "plan" ? "Lane" : "Task"} ${index + 1}`;

/** Why a draft cannot start; empty when it can. */
export function draftProblems(draft: Draft, fallback: ModelSelection | null): Array<string> {
  const noun = draft.kind === "plan" ? "lane" : "task";
  if (draft.rows.length === 0) return [`Add a ${noun}.`];
  const problems: Array<string> = [];
  if (draft.kind === "plan" && !draft.name.trim()) problems.push("Name the plan.");
  draft.rows.forEach((row, index) => {
    const who = rowName(draft, row, index);
    if (!row.name.trim()) problems.push(`${who}: give it a name.`);
    if (!row.instructions.trim()) problems.push(`${who}: say what this agent does.`);
    const selection = row.modelSelection ?? fallback;
    const problem = selection ? browserProblem(selection) : "No agent is available.";
    if (problem) problems.push(`${who}: ${problem}`);
  });
  if (draft.kind === "plan") {
    problems.push(
      ...ownershipProblems(
        draft.rows.map((row, index) => ({
          lane: rowName(draft, row, index),
          owns: ownsList(row.owns),
        })),
      ),
    );
  }
  return problems;
}

/** The plan as it stands, which may still have problems that stop it from starting. */
export const planOf = (draft: Draft, fallback: ModelSelection | null): BrowserPlan => ({
  id: draft.id,
  name: draft.name.trim(),
  lanes: draft.rows.map((row) => ({
    id: row.id,
    name: row.name.trim(),
    modelSelection: row.modelSelection ?? fallback!,
    instructions: row.instructions.trim(),
    owns: ownsList(row.owns),
  })),
});

/** Whether a plan has enough in it to be saved. */
export const savable = (draft: Draft, fallback: ModelSelection | null) =>
  draft.name.trim() !== "" &&
  draft.rows.length > 0 &&
  draft.rows.every(
    (row) =>
      row.name.trim() && row.instructions.trim() && (row.modelSelection ?? fallback) !== null,
  );

export function draftToPlan(
  draft: Draft,
  fallback: ModelSelection | null,
): { readonly plan: BrowserPlan } | { readonly problems: ReadonlyArray<string> } {
  const problems = draftProblems(draft, fallback);
  return problems.length > 0 ? { problems } : { plan: planOf(draft, fallback) };
}

const taskInput = (row: DraftRow, fallback: ModelSelection): AgentBrowserStartTaskInput => ({
  // The first line becomes the thread's title.
  text: `${row.name.trim()}\n\n${row.instructions.trim()}`,
  modelSelection: row.modelSelection ?? fallback,
});

export function draftToTasks(
  draft: Draft,
  fallback: ModelSelection | null,
):
  | { readonly tasks: ReadonlyArray<{ rowId: string; input: AgentBrowserStartTaskInput }> }
  | { readonly problems: ReadonlyArray<string> } {
  const problems = draftProblems(draft, fallback);
  return problems.length > 0
    ? { problems }
    : { tasks: draft.rows.map((row) => ({ rowId: row.id, input: taskInput(row, fallback!) })) };
}

export interface StartApi {
  readonly savePlan: (plan: BrowserPlan) => Promise<unknown>;
  readonly startPlan: (planId: string) => Promise<ReadonlyArray<ThreadId>>;
  readonly startTask: (input: AgentBrowserStartTaskInput) => Promise<ReadonlyArray<ThreadId>>;
  /** Whether Stop all was pressed after Start was. */
  readonly stoppedSince: () => Promise<boolean>;
  readonly stop: (threadIds: ReadonlyArray<ThreadId>) => Promise<unknown>;
  readonly stopAll: () => Promise<unknown>;
}

/** Runs one launch the user asked for; false when Stop all got there first or cut in. */
export async function launchUnlessStopped(
  api: StartApi,
  work: () => Promise<ReadonlyArray<ThreadId>>,
  onStarted?: () => Promise<void> | void,
) {
  if (await api.stoppedSince()) return false;
  let threadIds;
  try {
    threadIds = await work();
  } catch (error) {
    // Some of it may be running, under ids that never came back.
    if (await api.stoppedSince()) await api.stopAll();
    throw error;
  }
  const stopped = await api.stoppedSince();
  if (stopped) await api.stop(threadIds);
  await onStarted?.();
  return !stopped;
}

/** Drafts being started now, so a second card or the Plan view cannot start one again. */
const starting = new Set<string>();
export const isStarting = (id: string) => starting.has(id);

/** Runs a draft, because the user pressed Start. */
export async function startDraft(input: {
  readonly draft: Draft;
  readonly fallback: ModelSelection | null;
  /** Rows that already started, which a second press leaves alone. */
  readonly started: ReadonlySet<string>;
  readonly api: StartApi;
  readonly onStarted: (rowIds: ReadonlyArray<string>) => Promise<void> | void;
}) {
  const { draft, fallback, api } = input;
  const waiting = { ...draft, rows: draft.rows.filter((row) => !input.started.has(row.id)) };
  if (waiting.rows.length === 0 || starting.has(draft.id)) return;
  starting.add(draft.id);
  try {
    if (draft.kind === "tasks") {
      const converted = draftToTasks(waiting, fallback);
      if ("problems" in converted) throw new Error(converted.problems.join(" "));
      for (const task of converted.tasks) {
        const went = await launchUnlessStopped(
          api,
          () => api.startTask(task.input),
          () => input.onStarted([task.rowId]),
        );
        if (!went) return;
      }
      return;
    }
    const converted = draftToPlan(draft, fallback);
    if ("problems" in converted) throw new Error(converted.problems.join(" "));
    await api.savePlan(converted.plan);
    await launchUnlessStopped(
      api,
      () => api.startPlan(draft.id),
      () => input.onStarted(draft.rows.map((row) => row.id)),
    );
  } finally {
    starting.delete(draft.id);
  }
}
