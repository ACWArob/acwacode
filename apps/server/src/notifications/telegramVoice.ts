// @effect-diagnostics nodeBuiltinImport:off -- FFmpeg's pipe I/O needs a killable subprocess and bounded output.
import * as NodeChildProcess from "node:child_process";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { requiredScopesForRpcCall } from "../auth/RpcAuthorization.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { MAX_SPEECH_BYTES, SpeechService } from "../speech/SpeechService.ts";

export const MAX_VOICE_FILE_BYTES = 20_000_000;
export const MAX_VOICE_SECONDS = 300;

function decodeOpus(ogg: Uint8Array, signal: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-threads",
        "1",
        "-protocol_whitelist",
        "pipe",
        "-f",
        "ogg",
        "-i",
        "pipe:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-af",
        "aformat=sample_fmts=s16",
        "-t",
        String(MAX_VOICE_SECONDS),
        "-f",
        "f32le",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: MAX_SPEECH_BYTES, timeout: 30_000, signal },
      (error, pcm) => {
        if (error) reject(error);
        else resolve(pcm);
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(ogg);
  });
}

export const transcribe = Effect.fn("TelegramVoice.transcribe")(function* (ogg: Uint8Array) {
  const speech = yield* SpeechService;
  const pcm = yield* Effect.tryPromise({
    try: (signal) => decodeOpus(ogg, signal),
    catch: () => "Could not decode the voice note. Check that FFmpeg is installed on the server.",
  });
  const text = yield* speech
    .transcribe(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS)
    .pipe(
      Effect.mapError(
        () =>
          "Could not transcribe the voice note. Check the server’s local speech model in Settings.",
      ),
    );
  return text.trim();
});

export const launchVoiceThread = Effect.fn("TelegramVoice.launchThread")(function* (
  id: string,
  text: string,
  projectId: string | undefined,
) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const active = (yield* projects.list(
    projectId ? { projectIds: [ProjectId.make(projectId)] } : undefined,
  )).filter((project) => project.archivedAt === null);
  const project = active.length === 1 ? active[0] : undefined;
  if (!project)
    return yield* Effect.fail(
      "Set TELEGRAM_VOICE_PROJECT_ID to the project for new Telegram tasks.",
    );
  const preferences = resolveProjectSettings(
    yield* settings.getSettings,
    project.projectId,
    project,
  ).settings;
  const modelSelection = resolveNewThreadModelSelection({
    defaultSelection: preferences.defaultModelSelection,
    fallbackSelection: preferences.fallbackModelSelection,
    providers: yield* registry.getProviders,
    settings: preferences,
    projectId: project.projectId,
    now: yield* Clock.currentTimeMillis,
  }).selection;
  if (!modelSelection)
    return yield* Effect.fail("Choose a default model for the Telegram task project.");
  const threadId = ThreadId.make(id);
  const title = text.replace(/\s+/g, " ").trim().slice(0, 80);
  const input = {
    commandId: CommandId.make(id),
    threadId,
    projectId: project.projectId,
    title,
    generateTitle: false,
    modelSelection,
    runtimeMode: preferences.defaultRuntimeMode,
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    initialMessage: { messageId: MessageId.make(id), text, attachments: [] },
    createdBy: "user",
    creationSource: "mobile",
  } as const;
  const scopes = requiredScopesForRpcCall(ORCHESTRATION_V2_WS_METHODS.launchThread, input);
  if (!scopes.every((scope) => scope === AuthOrchestrationOperateScope)) {
    return yield* Effect.fail("The Telegram chat cannot start threads.");
  }
  yield* launches.launch(input);
  return { threadId, title };
});
