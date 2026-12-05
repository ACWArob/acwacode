import {
  AgentBrowserInputs,
  AgentBrowserPageResult,
  AgentBrowserScreenshotResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as AgentBrowser from "../../../agentBrowser/AgentBrowser.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    AgentBrowser.AgentBrowser,
  ],
};

const browserTool = <Name extends string, Parameters extends Schema.Top>(
  name: Name,
  description: string,
  parameters: Parameters,
  hints: { readonly readonly: boolean; readonly destructive: boolean },
) =>
  Tool.make(name, {
    ...shared,
    success: AgentBrowserPageResult,
    failureMode: "return",
    description,
    parameters,
  })
    .annotate(Tool.Readonly, hints.readonly)
    .annotate(Tool.Destructive, hints.destructive)
    .annotate(Tool.OpenWorld, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const looks = { readonly: true, destructive: false };
const acts = { readonly: false, destructive: false };
const changes = { readonly: false, destructive: true };

const BrowserOpenTool = browserTool(
  "browser_open",
  "Open a page in the user's own Chrome, with their sign-ins, in your own tab in a separate kotrai window, through the kotrai extension. Use it when the task needs the user's Chrome; `preview_*` is the separate T3 browser. You can never see their other tabs.",
  AgentBrowserInputs.open,
  acts,
);
const BrowserReadTool = browserTool(
  "browser_read",
  "Read your Chrome tab as text plus numbered elements to use as `ref`. Prefer it over screenshots. Password and verification-code fields are never readable.",
  AgentBrowserInputs.read,
  looks,
);
const BrowserClickTool = browserTool(
  "browser_click",
  "Click a numbered element from browser_read in your Chrome tab.",
  AgentBrowserInputs.click,
  changes,
);
const BrowserTypeTool = browserTool(
  "browser_type",
  "Replace the text of a numbered field in your Chrome tab. Passwords and codes are the user's to type.",
  AgentBrowserInputs.type,
  changes,
);
const BrowserSelectTool = browserTool(
  "browser_select",
  "Choose an option in a numbered dropdown in your Chrome tab.",
  AgentBrowserInputs.select,
  changes,
);
const BrowserScrollTool = browserTool(
  "browser_scroll",
  "Scroll your Chrome tab one screen, or to a numbered element.",
  AgentBrowserInputs.scroll,
  acts,
);
const BrowserUploadTool = browserTool(
  "browser_upload",
  "Attach a T3 attachment file to a numbered file input in your Chrome tab.",
  AgentBrowserInputs.upload,
  changes,
);
const BrowserWaitTool = browserTool(
  "browser_wait",
  "Wait until text appears in your Chrome tab, or for a number of milliseconds.",
  AgentBrowserInputs.wait,
  looks,
);
const BrowserDoneTool = browserTool(
  "browser_done",
  "Finish with your Chrome tab. It closes, unless keepOpen is true because the user must act there.",
  AgentBrowserInputs.done,
  acts,
);

export const BrowserScreenshotTool = Tool.make("browser_screenshot", {
  ...shared,
  success: AgentBrowserScreenshotResult,
  description:
    "Capture your Chrome tab as an image. Slower than browser_read; refused while a password or code field is filled in.",
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const AgentBrowserStandardToolkit = Toolkit.make(
  BrowserOpenTool,
  BrowserReadTool,
  BrowserClickTool,
  BrowserTypeTool,
  BrowserSelectTool,
  BrowserScrollTool,
  BrowserUploadTool,
  BrowserWaitTool,
  BrowserDoneTool,
);

export const AgentBrowserScreenshotToolkit = Toolkit.make(BrowserScreenshotTool);
