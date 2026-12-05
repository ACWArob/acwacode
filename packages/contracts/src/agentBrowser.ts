import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/**
 * The kotrai browser extension: agents drive the user's own Chrome through the `browser_*` MCP
 * tools. The extension registers over the WebSocket, the server forwards each call to it.
 */

export const AGENT_BROWSER_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const Ref = Schema.Int.check(Schema.isGreaterThan(0)).annotate({
  description: "Element number from browser_read.",
});

export const AgentBrowserInputs = {
  open: Schema.Struct({
    url: TrimmedNonEmptyString.annotate({ description: "http or https URL." }),
  }),
  read: Schema.Struct({
    offset: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
        description: "Where to continue long page text from.",
      }),
    ),
  }),
  click: Schema.Struct({ ref: Ref }),
  type: Schema.Struct({
    ref: Ref,
    text: Schema.String.check(Schema.isMaxLength(20_000)),
    submit: Schema.optional(
      Schema.Boolean.annotate({ description: "Submit the field's form afterwards." }),
    ),
  }),
  select: Schema.Struct({
    ref: Ref,
    value: Schema.String.annotate({ description: "Option value or visible label." }),
  }),
  scroll: Schema.Struct({
    direction: Schema.optional(Schema.Literals(["up", "down"])),
    ref: Schema.optional(Ref),
  }),
  screenshot: Schema.Void,
  upload: Schema.Struct({
    ref: Ref,
    attachmentPath: TrimmedNonEmptyString.annotate({
      description: "Absolute path of a T3 attachment file.",
    }),
  }),
  wait: Schema.Struct({
    text: Schema.optional(TrimmedNonEmptyString),
    ms: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60_000 }))),
  }),
  done: Schema.Struct({
    keepOpen: Schema.optional(
      Schema.Boolean.annotate({
        description: "True only while the user must act in the tab: login, code, or CAPTCHA.",
      }),
    ),
  }),
};

export const AgentBrowserOperation = Schema.Literals([
  "open",
  "read",
  "click",
  "type",
  "select",
  "scroll",
  "screenshot",
  "upload",
  "wait",
  "done",
]);
export type AgentBrowserOperation = typeof AgentBrowserOperation.Type;

/** What every page operation reports. `page` is the read tool's text and numbered elements. */
export const AgentBrowserPageResult = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  page: Schema.optional(Schema.String),
  nextOffset: Schema.optional(Schema.Int),
  note: Schema.optional(Schema.String),
});
export type AgentBrowserPageResult = typeof AgentBrowserPageResult.Type;

export const AgentBrowserScreenshotResult = Schema.Struct({
  url: Schema.String,
  screenshot: Schema.Struct({
    mimeType: Schema.Literal("image/png"),
    data: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  }),
});
export type AgentBrowserScreenshotResult = typeof AgentBrowserScreenshotResult.Type;

/** Another lane of the same plan and the sites only it may use. */
export const AgentBrowserOwner = Schema.Struct({
  lane: Schema.String,
  owns: Schema.Array(Schema.String),
});
export type AgentBrowserOwner = typeof AgentBrowserOwner.Type;

export const AgentBrowserRequest = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  threadId: ThreadId,
  /** The run asking, so its tabs close when that run ends. */
  runId: Schema.NullOr(Schema.String),
  /** The tab's banner reads "<agent>: <title>". */
  agent: Schema.String,
  title: Schema.String,
  /** Sites this thread may not touch because another lane owns them. */
  denied: Schema.Array(AgentBrowserOwner),
  operation: AgentBrowserOperation,
  input: Schema.Unknown,
  /** The attachment bytes for `upload`; the browser cannot read the server's disk. */
  file: Schema.optional(
    Schema.Struct({ name: Schema.String, mimeType: Schema.String, base64: Schema.String }),
  ),
  timeoutMs: Schema.Int,
});
export type AgentBrowserRequest = typeof AgentBrowserRequest.Type;

export const AgentBrowserStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("connected"), connectionId: TrimmedNonEmptyString }),
  Schema.Struct({
    type: Schema.Literal("request"),
    connectionId: TrimmedNonEmptyString,
    request: AgentBrowserRequest,
  }),
]);
export type AgentBrowserStreamEvent = typeof AgentBrowserStreamEvent.Type;

export const AgentBrowserConnectInput = Schema.Struct({ clientId: TrimmedNonEmptyString });
export type AgentBrowserConnectInput = typeof AgentBrowserConnectInput.Type;

/** Why the extension refused or failed a request. */
export const AgentBrowserRefusal = Schema.Literals([
  "needs_user",
  "stale_ref",
  "blocked",
  "failed",
]);
export type AgentBrowserRefusal = typeof AgentBrowserRefusal.Type;

export const AgentBrowserResponse = Schema.Struct({
  connectionId: TrimmedNonEmptyString,
  requestId: TrimmedNonEmptyString,
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ reason: AgentBrowserRefusal, message: Schema.String })),
});
export type AgentBrowserResponse = typeof AgentBrowserResponse.Type;

export const BrowserLane = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  modelSelection: ModelSelection,
  instructions: TrimmedNonEmptyString,
  /** Domains ("example.com", "localhost:8080") or URL prefixes ("example.com/forms"). */
  owns: Schema.Array(TrimmedNonEmptyString),
});
export type BrowserLane = typeof BrowserLane.Type;

export const BrowserPlan = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  lanes: Schema.Array(BrowserLane),
});
export type BrowserPlan = typeof BrowserPlan.Type;

/** A thread the extension started: a single task, or one lane of a plan run. */
export const BrowserTask = Schema.Struct({
  threadId: ThreadId,
  planId: Schema.optional(TrimmedNonEmptyString),
  /** Shared by the lanes started together; ownership applies between them. */
  planRunId: Schema.optional(TrimmedNonEmptyString),
  lane: Schema.optional(
    Schema.Struct({ id: Schema.String, name: Schema.String, owns: Schema.Array(Schema.String) }),
  ),
});
export type BrowserTask = typeof BrowserTask.Type;

export const AgentBrowserState = Schema.Struct({
  plans: Schema.Array(BrowserPlan),
  /** Newest last. */
  tasks: Schema.Array(BrowserTask),
});
export type AgentBrowserState = typeof AgentBrowserState.Type;

export const AgentBrowserStartTaskInput = Schema.Struct({
  text: TrimmedNonEmptyString,
  modelSelection: ModelSelection,
  /** Defaults to the "Browser tasks" project. */
  projectId: Schema.optional(ProjectId),
});
export type AgentBrowserStartTaskInput = typeof AgentBrowserStartTaskInput.Type;

export const AgentBrowserStartPlanInput = Schema.Struct({
  planId: TrimmedNonEmptyString,
  projectId: Schema.optional(ProjectId),
});
export type AgentBrowserStartPlanInput = typeof AgentBrowserStartPlanInput.Type;

export const AgentBrowserStartResult = Schema.Struct({ threadIds: Schema.Array(ThreadId) });
export type AgentBrowserStartResult = typeof AgentBrowserStartResult.Type;

export class AgentBrowserNotConnectedError extends Schema.TaggedError<AgentBrowserNotConnectedError>()(
  "AgentBrowserNotConnectedError",
  {},
) {
  override get message(): string {
    return "The kotrai Chrome extension is not connected. Ask the user to open Chrome and pair the extension. Do not use their other tabs another way.";
  }
}

export class AgentBrowserDomainOwnedError extends Schema.TaggedError<AgentBrowserDomainOwnedError>()(
  "AgentBrowserDomainOwnedError",
  { lane: Schema.String, host: Schema.String },
) {
  override get message(): string {
    return `${this.host} is owned by ${this.lane}, ask Adam.`;
  }
}

export class AgentBrowserRefusedError extends Schema.TaggedError<AgentBrowserRefusedError>()(
  "AgentBrowserRefusedError",
  { reason: AgentBrowserRefusal, explanation: Schema.String },
) {
  override get message(): string {
    return this.reason === "needs_user" ? `Needs Adam: ${this.explanation}` : this.explanation;
  }
}

export class AgentBrowserTimeoutError extends Schema.TaggedError<AgentBrowserTimeoutError>()(
  "AgentBrowserTimeoutError",
  { operation: AgentBrowserOperation, timeoutMs: Schema.Int },
) {
  override get message(): string {
    return `The browser did not answer ${this.operation} within ${this.timeoutMs} ms. The action may still have happened; read the page before retrying.`;
  }
}

export class AgentBrowserRequestError extends Schema.TaggedError<AgentBrowserRequestError>()(
  "AgentBrowserRequestError",
  { explanation: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.explanation;
  }
}

export const AgentBrowserError = Schema.Union([
  AgentBrowserNotConnectedError,
  AgentBrowserDomainOwnedError,
  AgentBrowserRefusedError,
  AgentBrowserTimeoutError,
  AgentBrowserRequestError,
]);
export type AgentBrowserError = typeof AgentBrowserError.Type;
