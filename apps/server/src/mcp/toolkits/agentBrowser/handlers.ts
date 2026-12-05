import {
  type AgentBrowserError,
  type AgentBrowserInputs,
  type AgentBrowserOperation,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as AgentBrowser from "../../../agentBrowser/AgentBrowser.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { AgentBrowserScreenshotToolkit, AgentBrowserStandardToolkit } from "./tools.ts";

/** An agent reads only the encoded fields of a failure, so the sentence goes in one. */
const toFailure = (error: AgentBrowserError) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "AgentBrowserDomainOwnedError" ||
      (error._tag === "AgentBrowserRefusedError" &&
        (error.reason === "needs_user" || error.reason === "blocked"))
        ? "capability_denied"
        : "invalid_request",
    message: error.message,
  });

const run = Effect.fnUntraced(function* <O extends AgentBrowserOperation>(
  operation: O,
  input: (typeof AgentBrowserInputs)[O]["Type"],
) {
  const { thread } = yield* McpInvocationContext.McpInvocationContext.pipe(
    Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "This tool")),
  );
  const browser = yield* AgentBrowser.AgentBrowser;
  return yield* browser.call(thread, operation, input).pipe(Effect.mapError(toFailure));
});

export const layerStandard = McpToolAccess.toLayer(AgentBrowserStandardToolkit, {
  browser_open: McpToolAccess.actsAsCaller((input) => run("open", input)),
  browser_read: McpToolAccess.readsAsCaller((input) => run("read", input)),
  browser_click: McpToolAccess.actsAsCaller((input) => run("click", input)),
  browser_type: McpToolAccess.actsAsCaller((input) => run("type", input)),
  browser_select: McpToolAccess.actsAsCaller((input) => run("select", input)),
  browser_scroll: McpToolAccess.actsAsCaller((input) => run("scroll", input)),
  browser_upload: McpToolAccess.actsAsCaller((input) => run("upload", input)),
  browser_wait: McpToolAccess.readsAsCaller((input) => run("wait", input)),
  browser_done: McpToolAccess.actsAsCaller((input) => run("done", input)),
});

export const layerScreenshot = McpToolAccess.toLayer(AgentBrowserScreenshotToolkit, {
  browser_screenshot: McpToolAccess.readsAsCaller(() => run("screenshot", undefined)),
});
