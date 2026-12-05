import {
  AGENT_BROWSER_MAX_UPLOAD_BYTES,
  AgentBrowserDomainOwnedError,
  AgentBrowserPageResult,
  AgentBrowserRequestError,
  AgentBrowserScreenshotResult,
  AgentBrowserState,
  CommandId,
  ThreadId,
  type AgentBrowserError,
  type AgentBrowserInputs,
  type AgentBrowserOperation,
  type AgentBrowserOwner,
  type AgentBrowserStartPlanInput,
  type AgentBrowserStartResult,
  type AgentBrowserStartTaskInput,
  type BrowserPlan,
  type BrowserTask,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { ownerOfUrl, ownershipProblems } from "@t3tools/shared/browserOwnership";
import { isChatOnlyModel, pageReadBudget } from "@t3tools/shared/chatOnlyModel";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Mime from "effect/http/Mime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentBrowserBroker from "./AgentBrowserBroker.ts";

const BROWSER_PROJECT_NAME = "Browser tasks";
const MAX_TASKS = 200;
const MAX_ORIGINS = 20;
const TITLE_MAX_CHARS = 60;

const chatOnlyProblem = (who: string, selection: ModelSelection) =>
  `${who} uses ${selection.model}, which is chat only and cannot control the browser.`;

const TASK_BRIEFING =
  "(kotrai browser task: do this in my Chrome with the browser_* tools from T3 Code. Start with browser_open, then work from browser_read; use browser_screenshot only when the text is not enough. If a step needs me, such as a login, password, code, CAPTCHA or download, call browser_done with keepOpen true and tell me what to do. When you are finished, call browser_done.)";

const Stored = Schema.fromJsonString(AgentBrowserState);
const decodeStored = Schema.decodeUnknownEffect(Stored);
const encodeStored = Schema.encodeEffect(Stored);
const decodePageResult = Schema.decodeUnknownEffect(AgentBrowserPageResult);
const decodeScreenshotResult = Schema.decodeUnknownEffect(AgentBrowserScreenshotResult);

type OperationInput<O extends AgentBrowserOperation> = (typeof AgentBrowserInputs)[O]["Type"];

export interface AgentBrowserCaller {
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
}

/** `example.com` and `localhost:3000` are accepted; other schemes are not web pages. */
const toWebUrl = (value: string): string | null => {
  const trimmed = value.trim();
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed)
      ? null
      : `${/^(localhost|127\.0\.0\.1)([:/]|$)/i.test(trimmed) ? "http" : "https"}://${trimmed}`;
  if (withScheme === null) return null;
  try {
    return new URL(withScheme).href;
  } catch {
    return null;
  }
};

const timeoutFor = (operation: AgentBrowserOperation, input: unknown) => {
  if (operation === "open") return 45_000;
  if (operation !== "wait") return 30_000;
  const ms = (input as OperationInput<"wait">).ms;
  return (ms ?? 30_000) + 5_000;
};

const requestError = (explanation: string) => (cause: unknown) =>
  new AgentBrowserRequestError({ explanation, cause });

/** The extension's tool calls, plus the tasks and plans it starts. */
export class AgentBrowser extends Context.Service<
  AgentBrowser,
  {
    /** Runs one `browser_*` tool in the caller's own tabs, within its lane's sites. */
    readonly call: <O extends AgentBrowserOperation>(
      caller: AgentBrowserCaller,
      operation: O,
      input: OperationInput<O>,
    ) => Effect.Effect<
      O extends "screenshot" ? AgentBrowserScreenshotResult : AgentBrowserPageResult,
      AgentBrowserError
    >;
    readonly getState: Effect.Effect<AgentBrowserState, AgentBrowserRequestError>;
    readonly savePlan: (
      plan: BrowserPlan,
    ) => Effect.Effect<AgentBrowserState, AgentBrowserRequestError>;
    readonly deletePlan: (
      planId: string,
    ) => Effect.Effect<AgentBrowserState, AgentBrowserRequestError>;
    readonly startTask: (
      input: AgentBrowserStartTaskInput,
    ) => Effect.Effect<AgentBrowserStartResult, AgentBrowserRequestError>;
    /** One thread per lane. Refused while two lanes own the same site. */
    readonly startPlan: (
      input: AgentBrowserStartPlanInput,
    ) => Effect.Effect<AgentBrowserStartResult, AgentBrowserRequestError>;
  }
>()("t3/agentBrowser/AgentBrowser") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const broker = yield* AgentBrowserBroker.AgentBrowserBroker;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const writeLock = yield* Semaphore.make(1);
  const projectLock = yield* Semaphore.make(1);

  const statePath = path.join(config.stateDir, "agent-browser.json");
  const uuid = random.uuidV4().pipe(Effect.orDie);

  const readState = fileSystem.readFileString(statePath).pipe(
    Effect.flatMap(decodeStored),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed<AgentBrowserState>({ plans: [], tasks: [] })
          : Effect.fail(requestError("Could not read the browser plans.")(cause)),
      SchemaError: (cause) =>
        Effect.fail(requestError("The saved browser plans are unreadable.")(cause)),
    }),
  );

  const updateState = Effect.fn("AgentBrowser.updateState")(function* (
    change: (state: AgentBrowserState) => AgentBrowserState,
  ) {
    return yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const next = change(yield* readState);
        const failed = requestError("Could not save the browser plans.");
        const contents = yield* encodeStored(next).pipe(Effect.mapError(failed));
        yield* writeFileStringAtomically({ filePath: statePath, contents }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.mapError(failed),
        );
        return next;
      }),
    );
  });

  const shellOf = (threadId: ThreadId) =>
    threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(requestError("Could not read the calling thread.")));

  /** The threads that made or messaged this one: its parent and any agent that sent to it. */
  const originsOf = Effect.fn("AgentBrowser.originsOf")(function* (threadId: ThreadId) {
    const parent = (yield* shellOf(threadId))?.lineage.parentThreadId;
    const { messages } = yield* threads
      .getThreadRecords(threadId, ["messages"])
      .pipe(Effect.mapError(requestError("Could not read the calling thread.")));
    return [parent, ...messages.map((message) => message.senderThreadId)].filter(
      (origin) => origin !== null && origin !== undefined,
    );
  });

  /**
   * The tasks this thread works for: its own, or those of the agents that delegated to it,
   * created it or sent it work, so a lane cannot leave its sites behind by using another thread.
   */
  const tasksFor = Effect.fn("AgentBrowser.tasksFor")(function* (threadId: ThreadId) {
    const { tasks } = yield* readState;
    const found: Array<BrowserTask> = [];
    const queue = [threadId];
    const seen = new Set(queue);
    for (let index = 0; index < queue.length && index < MAX_ORIGINS; index += 1) {
      const id = queue[index]!;
      const task = tasks.find((candidate) => candidate.threadId === id);
      if (task !== undefined) {
        found.push(task);
        continue;
      }
      // Only plans restrict anything, so a thread's history is read only while one has run.
      if (!tasks.some((candidate) => candidate.planRunId !== undefined)) break;
      for (const origin of yield* originsOf(id)) {
        if (seen.has(origin)) continue;
        seen.add(origin);
        queue.push(origin);
      }
    }
    return { found, tasks };
  });

  const deniedFor = (
    task: BrowserTask,
    tasks: ReadonlyArray<BrowserTask>,
  ): Array<AgentBrowserOwner> =>
    task.planRunId === undefined
      ? []
      : tasks.flatMap((other) =>
          other.planRunId === task.planRunId && other.lane && other.lane.id !== task.lane?.id
            ? [{ lane: other.lane.name, owns: other.lane.owns }]
            : [],
        );

  const refuseOwned = (url: string, denied: ReadonlyArray<AgentBrowserOwner>) => {
    const owner = ownerOfUrl(url, denied);
    return owner === null
      ? Effect.void
      : Effect.fail(
          new AgentBrowserDomainOwnedError({ lane: owner.lane, host: new URL(url).host }),
        );
  };

  const readUpload = Effect.fn("AgentBrowser.readUpload")(function* (attachmentPath: string) {
    const refused = requestError("browser_upload only sends files from T3 attachments.");
    const [root, file] = yield* Effect.all([
      fileSystem.realPath(config.attachmentsDir),
      fileSystem.realPath(attachmentPath),
    ]).pipe(Effect.mapError(refused));
    if (!file.startsWith(`${root}${path.sep}`)) return yield* refused(undefined);
    const stat = yield* fileSystem.stat(file).pipe(Effect.mapError(refused));
    if (stat.type !== "File" || Number(stat.size) > AGENT_BROWSER_MAX_UPLOAD_BYTES) {
      return yield* new AgentBrowserRequestError({
        explanation: `browser_upload sends one file of at most ${AGENT_BROWSER_MAX_UPLOAD_BYTES} bytes.`,
      });
    }
    const bytes = yield* fileSystem.readFile(file).pipe(Effect.mapError(refused));
    return {
      name: path.basename(file),
      mimeType: Option.getOrElse(Mime.getType(file), () => "application/octet-stream"),
      base64: Buffer.from(bytes).toString("base64"),
    };
  });

  const call = Effect.fn("AgentBrowser.call")(function* (
    caller: AgentBrowserCaller,
    operation: AgentBrowserOperation,
    input: unknown,
  ) {
    const { found, tasks } = yield* tasksFor(caller.threadId);
    const task = found[0];
    const denied = found.flatMap((each) => deniedFor(each, tasks));
    let sent = input;
    if (operation === "open") {
      const url = toWebUrl((input as OperationInput<"open">).url);
      if (url === null) {
        return yield* new AgentBrowserRequestError({
          explanation: "browser_open takes an http or https URL.",
        });
      }
      yield* refuseOwned(url, denied);
      sent = { url };
    }
    const file =
      operation === "upload"
        ? yield* readUpload((input as OperationInput<"upload">).attachmentPath)
        : undefined;
    const shell = yield* shellOf(caller.threadId);
    const budget = shell ? pageReadBudget(shell.modelSelection.model) : undefined;
    if (operation === "read" && budget !== undefined) {
      sent = { ...(input as OperationInput<"read">), budget };
    }
    const provider = (yield* providers.getProviders).find(
      (candidate) => candidate.instanceId === caller.providerInstanceId,
    );
    const answer = yield* broker.request({
      threadId: caller.threadId,
      runId: shell?.activeRunId ?? shell?.latestRunId ?? null,
      agent: provider?.displayName ?? caller.providerInstanceId,
      title: task?.lane?.name ?? shell?.title ?? "Browser task",
      denied,
      operation,
      input: sent,
      ...(file === undefined ? {} : { file }),
      timeoutMs: timeoutFor(operation, input),
    });
    const decoded: Effect.Effect<
      AgentBrowserPageResult | AgentBrowserScreenshotResult,
      Schema.SchemaError
    > = operation === "screenshot" ? decodeScreenshotResult(answer) : decodePageResult(answer);
    const result = yield* decoded.pipe(
      Effect.mapError(requestError("The extension sent an unreadable answer.")),
    );
    // A click or redirect can land on another lane's site; its content stays there.
    yield* refuseOwned(result.url, denied);
    return result;
  });

  const browserProject = projectLock.withPermits(1)(
    Effect.gen(function* () {
      const failed = requestError(`Could not open the "${BROWSER_PROJECT_NAME}" project.`);
      const existing = (yield* projects.listShells().pipe(Effect.mapError(failed))).find(
        (project) => project.title === BROWSER_PROJECT_NAME && !project.archivedAt,
      );
      if (existing !== undefined) return existing.id;
      const created = yield* folders
        .createNamedProject({ name: BROWSER_PROJECT_NAME, blank: true })
        .pipe(Effect.mapError(failed));
      return created.projectId;
    }),
  );

  const launch = Effect.fn("AgentBrowser.launch")(function* (input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly generateTitle: boolean;
    readonly text: string;
    readonly modelSelection: ModelSelection;
  }) {
    const failed = requestError(`Could not start "${input.title}".`);
    const { defaultRuntimeMode } = yield* settings.getSettings.pipe(Effect.mapError(failed));
    yield* launches
      .launch({
        commandId: CommandId.make(`agent-browser:${yield* uuid}`),
        threadId: input.threadId,
        projectId: input.projectId,
        title: input.title,
        generateTitle: input.generateTitle,
        modelSelection: input.modelSelection,
        runtimeMode: defaultRuntimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: { text: input.text, attachments: [] },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.mapError(failed));
  });

  const addTasks = (added: ReadonlyArray<BrowserTask>) =>
    updateState((state) => ({ ...state, tasks: [...state.tasks, ...added].slice(-MAX_TASKS) }));

  const removeTasks = (ids: ReadonlyArray<ThreadId>) =>
    updateState((state) => ({
      ...state,
      tasks: state.tasks.filter((task) => !ids.includes(task.threadId)),
    }));

  const startTask: AgentBrowser["Service"]["startTask"] = Effect.fn("AgentBrowser.startTask")(
    function* (input) {
      if (isChatOnlyModel(input.modelSelection.model)) {
        return yield* new AgentBrowserRequestError({
          explanation: chatOnlyProblem("This task", input.modelSelection),
        });
      }
      const projectId = input.projectId ?? (yield* browserProject);
      const threadId = ThreadId.make(yield* uuid);
      yield* addTasks([{ threadId }]);
      yield* launch({
        threadId,
        projectId,
        title: input.text.split("\n")[0]!.slice(0, TITLE_MAX_CHARS).trim(),
        generateTitle: true,
        text: `${input.text}\n\n${TASK_BRIEFING}`,
        modelSelection: input.modelSelection,
      }).pipe(Effect.tapError(() => removeTasks([threadId])));
      return { threadIds: [threadId] };
    },
  );

  const startPlan: AgentBrowser["Service"]["startPlan"] = Effect.fn("AgentBrowser.startPlan")(
    function* (input) {
      const plan = (yield* readState).plans.find((candidate) => candidate.id === input.planId);
      if (plan === undefined) {
        return yield* new AgentBrowserRequestError({ explanation: "That plan no longer exists." });
      }
      const problems = ownershipProblems(
        plan.lanes.map((lane) => ({ lane: lane.name, owns: lane.owns })),
      );
      if (new Set(plan.lanes.map((lane) => lane.id)).size !== plan.lanes.length) {
        problems.push("Two lanes share an id.");
      }
      if (plan.lanes.length === 0) problems.push("The plan has no lanes.");
      for (const lane of plan.lanes) {
        if (isChatOnlyModel(lane.modelSelection.model)) {
          problems.push(chatOnlyProblem(lane.name, lane.modelSelection));
        }
      }
      if (problems.length > 0) {
        return yield* new AgentBrowserRequestError({ explanation: problems.join(" ") });
      }
      const projectId = input.projectId ?? (yield* browserProject);
      const planRunId = yield* uuid;
      const lanes = yield* Effect.forEach(plan.lanes, (lane) =>
        uuid.pipe(Effect.map((id) => ({ lane, threadId: ThreadId.make(id) }))),
      );
      // Every lane's sites are on record before any agent can make its first call.
      yield* addTasks(
        lanes.map(({ lane, threadId }) => ({
          threadId,
          planId: plan.id,
          planRunId,
          lane: { id: lane.id, name: lane.name, owns: lane.owns },
        })),
      );
      const started: Array<ThreadId> = [];
      for (const { lane, threadId } of lanes) {
        const owns = lane.owns.length > 0 ? ` Your sites: ${lane.owns.join(", ")}.` : "";
        yield* launch({
          threadId,
          projectId,
          title: `${plan.name}: ${lane.name}`,
          generateTitle: false,
          text: `${lane.instructions}\n\n${TASK_BRIEFING}\n(You are the lane "${lane.name}" of the plan "${plan.name}".${owns} Other lanes own other sites; if a tool says a site is owned by another lane, ask me.)`,
          modelSelection: lane.modelSelection,
        }).pipe(
          Effect.tapError(() =>
            removeTasks(lanes.map((each) => each.threadId).filter((id) => !started.includes(id))),
          ),
        );
        started.push(threadId);
      }
      return { threadIds: started };
    },
  );

  const savePlan: AgentBrowser["Service"]["savePlan"] = Effect.fn("AgentBrowser.savePlan")((plan) =>
    updateState((state) => ({
      ...state,
      plans: state.plans.some((each) => each.id === plan.id)
        ? state.plans.map((each) => (each.id === plan.id ? plan : each))
        : [...state.plans, plan],
    })),
  );

  const deletePlan: AgentBrowser["Service"]["deletePlan"] = Effect.fn("AgentBrowser.deletePlan")(
    (planId) =>
      updateState((state) => ({
        ...state,
        plans: state.plans.filter((plan) => plan.id !== planId),
      })),
  );

  return AgentBrowser.of({
    // The decoder chosen above matches the operation, which the types cannot follow.
    call: call as AgentBrowser["Service"]["call"],
    getState: readState,
    savePlan,
    deletePlan,
    startTask,
    startPlan,
  });
});

export const layer = Layer.effect(AgentBrowser, make);
