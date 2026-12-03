import { CommandId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export const start = Effect.fn("ThreadAutoArchiveService.start")(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const sweep = Effect.fn("ThreadAutoArchiveService.sweep")(function* () {
    if (!(yield* settings.getSettings).autoArchiveThreads) return;
    const candidates = yield* projections.getAutoArchiveCandidates(yield* DateTime.now);
    for (const threadId of candidates) {
      const commandId = CommandId.make(`server:auto-archive:${yield* random.uuidV4()}`);
      yield* orchestrator
        .dispatch({ type: "thread.auto-archive", threadId, commandId })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Automatic thread archive failed", { threadId, cause }),
          ),
        );
    }
  });
  yield* forkParked(
    sweep().pipe(
      Effect.catch((cause) => Effect.logWarning("Automatic archive scan failed", { cause })),
      Effect.repeat(Schedule.spaced("5 minutes")),
      Effect.asVoid,
    ),
  );
});
