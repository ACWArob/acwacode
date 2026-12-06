import {
  OrchestratorMcpFailure,
  PeerLinkClientPairingCode,
  PeerLinkClientPairingRequest,
} from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as EnvironmentAuth from "../../../auth/EnvironmentAuth.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const LINK_PAIR_CLIENT_TOOL = "t3_link_pair_client";

const LinkPairClientTool = Tool.make(LINK_PAIR_CLIENT_TOOL, {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    EnvironmentAuth.EnvironmentAuth,
  ],
  description:
    "For a T3 Code environment linked here with full access: a one-time pairing code for one of its own clients.",
  parameters: PeerLinkClientPairingRequest,
  success: PeerLinkClientPairingCode,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.shownOnlyToLinks);

export const LinkPairingToolkit = Toolkit.make(LinkPairClientTool);
