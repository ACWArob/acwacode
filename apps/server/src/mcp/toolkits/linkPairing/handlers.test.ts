import { expect, it } from "@effect/vitest";
import { type AuthMcpClientAccess, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as EnvironmentAuth from "../../../auth/EnvironmentAuth.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as LinkPairingHandlers from "./handlers.ts";
import { LinkPairingToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:mac");

const pairWith = (client: McpInvocationContext.McpClientCaller | undefined) =>
  Effect.gen(function* () {
    const issued = yield* Ref.make<ReadonlyArray<unknown>>([]);
    const result = yield* Effect.gen(function* () {
      const toolkit = yield* LinkPairingToolkit;
      const outputs = yield* toolkit
        .handle("t3_link_pair_client", {
          label: "iPad via kotrai-server",
          scopes: ["orchestration:read", "orchestration:operate"],
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      return outputs.at(-1)?.result;
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(LinkPairingHandlers.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.succeed(McpInvocationContext.McpInvocationContext, {
                environmentId,
                requestNamespace: "client:link",
                thread: undefined,
                client,
                capabilities: new Set(["orchestration" as const]),
                issuedAt: 0,
              }),
              Layer.mock(ThreadManagement.ThreadManagementService)({}),
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                issuePairingCredential: (input) =>
                  Ref.update(issued, (all) => [...all, input]).pipe(
                    Effect.as({
                      id: "pairing:1",
                      credential: "ONE-TIME",
                      expiresAt: DateTime.makeUnsafe(0),
                    }),
                  ),
              }),
            ),
          ),
        ),
      ),
    );
    return { result, issued: yield* Ref.get(issued) };
  });

const link = (access: AuthMcpClientAccess, linked = true) => ({
  sessionId: "session:link",
  label: "kotrai-server",
  access,
  linked,
});

it.effect("pairs a client for a full-access link with the scopes it asked for", () =>
  Effect.gen(function* () {
    const { result, issued } = yield* pairWith(link("full-access"));
    expect(result).toMatchObject({ credential: "ONE-TIME" });
    expect(issued).toEqual([
      {
        label: "iPad via kotrai-server",
        scopes: ["orchestration:read", "orchestration:operate"],
      },
    ]);
  }),
);

it.effect("refuses a link below full access, an outside client, and a narrowed request", () =>
  Effect.gen(function* () {
    for (const client of [
      link("auto"),
      link("full-access", false),
      { ...link("full-access"), narrowedTo: { runtimeMode: "auto", interactionMode: "default" } },
    ] as const) {
      const { result, issued } = yield* pairWith(client);
      expect(result).toMatchObject({ code: "capability_denied" });
      expect(issued).toEqual([]);
    }
  }),
);
