/** `startDraft`'s way to the server, for the draft card and the Plan view. */
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { readSession, SESSION } from "../messages.ts";
import type { StartApi } from "./draft.ts";
import { stop } from "./ui.tsx";
import type { Server } from "./useServer.ts";

/** Make one as Start is pressed: Stop all counts from that moment. */
export function startApi(server: Server): StartApi {
  const pressedAt = Date.now();
  const client = server.client!;
  return {
    savePlan: async (plan) =>
      server.setState(await Effect.runPromise(client[WS_METHODS.agentBrowserSavePlan](plan))),
    startPlan: async (planId) =>
      (await Effect.runPromise(client[WS_METHODS.agentBrowserStartPlan]({ planId }))).threadIds,
    startTask: async (input) =>
      (await Effect.runPromise(client[WS_METHODS.agentBrowserStartTask](input))).threadIds,
    stoppedSince: async () => ((await readSession<number>(SESSION.stoppedAll)) ?? 0) >= pressedAt,
    stop: (threadIds) => stop({ type: "stop", threadIds }),
    stopAll: () => stop({ type: "stopAll" }),
  };
}
