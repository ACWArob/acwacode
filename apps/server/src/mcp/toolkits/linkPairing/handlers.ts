import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as EnvironmentAuth from "../../../auth/EnvironmentAuth.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { LinkPairingToolkit } from "./tools.ts";

const notAFullAccessLink = new OrchestratorMcpFailure({
  code: "capability_denied",
  message:
    "Only another T3 Code environment linked here with full access can pair its clients here.",
});

/**
 * A full-access link can already run anything here as this user, so pairing one of its
 * clients grants nothing new. Below full access it would widen the link, so it is refused.
 */
export const layer = McpToolAccess.toLayer(LinkPairingToolkit, {
  t3_link_pair_client: McpToolAccess.writes(
    (request) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const client = scope.client;
        if (
          scope.thread !== undefined ||
          client?.linked !== true ||
          McpInvocationContext.clientModeCeiling(client).runtimeMode !== "full-access"
        ) {
          return yield* notAFullAccessLink;
        }
        if (request.scopes.length === 0) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A client pairing needs at least one scope.",
          });
        }
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const issued = yield* auth
          .issuePairingCredential({ label: request.label, scopes: request.scopes })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
            ),
          );
        return { credential: issued.credential, expiresAt: issued.expiresAt };
      }),
    { linkedCallers: "allowed" },
  ),
});
