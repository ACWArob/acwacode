// @effect-diagnostics nodeBuiltinImport:off -- Use the same token hashing primitive as server auth.
import * as NodeCrypto from "node:crypto";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { requiredScopesForRpcCall } from "../auth/RpcAuthorization.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import {
  answerDue,
  canPing,
  finalAnswer,
  inboundTarget,
  isPairedPrivateChat,
  isQuiet,
  type InboundTarget,
  type OwnedThread,
  type TelegramMessage,
} from "./telegramPolicy.ts";

import * as TelegramVoice from "./telegramVoice.ts";

interface Notice {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly body: string;
  readonly path: string;
  readonly approval?: { readonly threadId: ThreadId; readonly requestId: RuntimeRequestId };
}

const HELP = [
  "kotrai bot",
  "• Send a message to start a new kotrai thread.",
  "• Send a voice note to start one by voice.",
  "• Reply to any bot message to continue that thread.",
  "• When a thread you started here finishes, its answer comes back here.",
  "• Approve or Deny buttons answer an agent's approval request.",
  "/help shows this list.",
].join("\n");

interface Update {
  readonly update_id: number;
  readonly message?: TelegramMessage;
  readonly callback_query?: {
    readonly id: string;
    readonly from: { readonly id: number };
    readonly message?: { readonly chat: TelegramMessage["chat"]; readonly message_id: number };
    readonly data?: string;
  };
}

async function telegramRequest<T>(
  token: string,
  method: string,
  body: object,
  signal: AbortSignal,
) {
  // @effect-diagnostics-next-line globalFetch:off -- The bot token is in the URL and must stay out of HTTP spans.
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  });
  if (!response.ok) throw new Error("Telegram request failed");
  const payload = (await response.json()) as { ok: boolean; result: T };
  if (!payload.ok) throw new Error("Telegram request failed");
  return payload.result;
}

async function downloadVoice(token: string, path: string, signal: AbortSignal) {
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.[a-zA-Z0-9]+$/.test(path)) {
    throw new Error("Invalid Telegram file path");
  }
  // @effect-diagnostics-next-line globalFetch:off -- The bot token is in the URL and must stay out of HTTP spans.
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  });
  if (!response.ok || !response.body) throw new Error("Telegram file unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > TelegramVoice.MAX_VOICE_FILE_BYTES) throw new Error("Telegram file too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function configuration() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const origin = URL.parse(process.env.TELEGRAM_KOTRAI_URL ?? "");
  if (!token || origin?.protocol !== "https:" || process.env.TELEGRAM_NOTIFICATIONS === "off")
    return null;
  return {
    token,
    origin,
    pairCode: process.env.TELEGRAM_PAIR_CODE,
    voiceProjectId: process.env.TELEGRAM_VOICE_PROJECT_ID?.trim(),
  };
}

const storedPairing = Effect.fn("Telegram.storedPairing")(function* (token: string) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const bot = NodeCrypto.createHash("sha256").update(token).digest("hex").slice(0, 24);
  const file = path.join(config.stateDir, `telegram-${bot}.chat`);
  const stored = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
  const value = Number(stored);
  return { fs, file, chatId: Number.isSafeInteger(value) && value > 0 ? value : null };
});

export const status = Effect.fn("Telegram.status")(function* () {
  const config = configuration();
  if (config === null) return "off" as const;
  const pairing = yield* storedPairing(config.token);
  return pairing.chatId === null ? ("unpaired" as const) : ("paired" as const);
});

export const start = Effect.fn("Telegram.start")(function* () {
  const config = configuration();
  if (config === null) return null;
  const { token, origin, pairCode, voiceProjectId } = config;
  const pairing = yield* storedPairing(token);
  let chatId = pairing.chatId;

  const threads = yield* ThreadManagement.ThreadManagementService;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const openButton = (threadId: ThreadId) => ({
    inline_keyboard: [
      [{ text: "Open in kotrai", url: new URL(`/${environmentId}/${threadId}`, origin).href }],
    ],
  });
  // Threads started or continued from the chat, whose finished answers go back to it.
  const owned = new Map<ThreadId, OwnedThread>();
  const own = Effect.fn("Telegram.own")(function* (threadId: ThreadId) {
    const previous = owned.get(threadId);
    owned.delete(threadId);
    owned.set(threadId, previous ?? { since: yield* Clock.currentTimeMillis, answeredRunId: null });
    if (owned.size > 200) {
      const oldest = owned.keys().next().value;
      if (oldest !== undefined) owned.delete(oldest);
    }
  });
  const deliveries = new Map<number, readonly Notice[]>();
  const replyThreads = new Map<number, ThreadId>();
  const rememberReply = (messageId: number, threadId: ThreadId) => {
    replyThreads.set(messageId, threadId);
    if (replyThreads.size > 1000) {
      const oldest = replyThreads.keys().next().value;
      if (oldest !== undefined) replyThreads.delete(oldest);
    }
  };
  const queued = new Map<ThreadId, Notice>();
  let sent: number[] = [];
  let offset = 0;
  const settings = yield* ServerSettings.ServerSettingsService;

  const call = <T>(method: string, body: object) =>
    Effect.tryPromise({
      try: (signal) => telegramRequest<T>(token, method, body, signal),
      catch: () => "Telegram API request failed",
    });

  const flush = Effect.gen(function* () {
    if (chatId === null || queued.size === 0) return;
    const config = yield* settings.getSettings;
    if (!config.telegramNotifications) {
      queued.clear();
      replyThreads.clear();
      deliveries.clear();
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    sent = sent.filter((at) => at > now - 3_600_000);
    if (
      isQuiet(now, config.telegramQuietStart, config.telegramQuietEnd) ||
      !canPing(sent, now, config.telegramHourlyLimit)
    )
      return;

    const notices = [...queued.values()].slice(0, 10);
    const text = notices
      .map(
        ({ title, body }) => `${title}
${body.slice(0, 240)}`,
      )
      .join("\n");
    const result = yield* call<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text,
      reply_markup: {
        inline_keyboard: notices.flatMap(({ body, path, approval }, index) => [
          [
            {
              text: notices.length === 1 ? "Open in kotrai" : body.slice(0, 40),
              url: new URL(path, origin).href,
            },
          ],
          ...(approval === undefined
            ? []
            : [
                [
                  { text: "Approve", callback_data: `accept:${index}` },
                  { text: "Deny", callback_data: `decline:${index}` },
                ],
              ]),
        ]),
      },
    });
    sent.push(now);
    deliveries.set(result.message_id, notices);
    if (deliveries.size > 1000) {
      const oldest = deliveries.keys().next().value;
      if (oldest !== undefined) deliveries.delete(oldest);
    }
    for (const notice of notices) {
      if (queued.get(notice.threadId) === notice) queued.delete(notice.threadId);
    }
    const first = notices[0];
    if (notices.length === 1 && first !== undefined)
      rememberReply(result.message_id, first.threadId);
  });

  // The server administrator grants the paired private chat orchestration access.
  const operate = (command: OrchestrationV2Command) => {
    const scopes = requiredScopesForRpcCall(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, command);
    return scopes.every((scope) => scope === AuthOrchestrationOperateScope)
      ? threads
          .dispatch(
            ThreadManagement.withCreationProvenance(command, {
              createdBy: "user",
              creationSource: "mobile",
            }),
          )
          .pipe(Effect.as(true))
      : Effect.succeed(false);
  };

  const answerApproval = Effect.fn("Telegram.answerApproval")(function* (
    callback: NonNullable<Update["callback_query"]>,
    updateId: number,
  ) {
    if (
      chatId === null ||
      callback.message === undefined ||
      !isPairedPrivateChat(chatId, { ...callback.message, from: callback.from })
    )
      return;
    const match = /^(accept|decline):([0-9])$/.exec(callback.data ?? "");
    const approval =
      match === null
        ? undefined
        : deliveries.get(callback.message.message_id)?.[Number(match[2])]?.approval;
    let handled = false;
    if (approval && match) {
      const snapshot = yield* threads.getAgentAwarenessSnapshot(approval.threadId);
      if (snapshot.threads[0]?.pendingRuntimeRequest?.id === approval.requestId) {
        handled = yield* operate({
          type: "runtime-request.respond",
          commandId: CommandId.make(`telegram:${chatId}:${updateId}`),
          threadId: approval.threadId,
          requestId: approval.requestId,
          decision: match[1] === "accept" ? "accept" : "decline",
        }).pipe(Effect.orElseSucceed(() => false));
      }
    }
    yield* call("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: handled ? "Response sent" : "Approval is unavailable",
    });
  });

  const sendReply = (id: string, threadId: ThreadId, text: string) =>
    operate({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      messageId: MessageId.make(id),
      threadId,
      text,
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "mobile",
    });

  const echo = (pairedChat: number, message: TelegramMessage, text: string, threadId?: ThreadId) =>
    call<{ message_id: number }>("sendMessage", {
      chat_id: pairedChat,
      text,
      ...(threadId === undefined ? {} : { reply_markup: openButton(threadId) }),
      ...(message.message_id === undefined
        ? {}
        : {
            reply_parameters: {
              message_id: message.message_id,
              allow_sending_without_reply: true,
            },
          }),
    });

  const route = Effect.fn("Telegram.route")(function* (
    id: string,
    target: Exclude<InboundTarget<ThreadId>, { type: "help" }>,
    text: string,
  ) {
    const threadId = target.type === "reply" ? target.thread : ThreadId.make(id);
    // Owned before dispatch, so a run that finishes quickly still sends its answer back.
    if (target.type !== "unknown-reply") yield* own(threadId);
    return yield* Effect.gen(function* () {
      switch (target.type) {
        case "unknown-reply":
          return yield* Effect.fail(
            "The replied-to message has no active thread link. Send it on its own to start a thread.",
          );
        case "reply":
          if (yield* sendReply(id, threadId, text)) return { threadId, heading: "Sent to kotrai" };
          return yield* Effect.fail("The Telegram chat cannot send messages to that thread.");
        case "new": {
          const launched = yield* TelegramVoice.launchVoiceThread(id, text, voiceProjectId);
          return { threadId: launched.threadId, heading: `Sent to kotrai: ${launched.title}` };
        }
      }
    }).pipe(
      Effect.mapError((error) =>
        typeof error === "string" ? error : "Could not send the message to kotrai.",
      ),
      Effect.tapError(() =>
        Effect.sync(() => {
          if (target.type === "new") owned.delete(threadId);
        }),
      ),
    );
  });

  const handleText = Effect.fn("Telegram.handleText")(function* (
    id: string,
    pairedChat: number,
    message: TelegramMessage,
    target: InboundTarget<ThreadId>,
  ) {
    const text = message.text?.trim();
    if (target.type === "help" || !text) {
      yield* echo(pairedChat, message, HELP);
      return;
    }
    const routed = yield* route(id, target, text).pipe(Effect.result);
    if (routed._tag === "Failure") {
      yield* echo(pairedChat, message, routed.failure);
      return;
    }
    const sent = yield* echo(pairedChat, message, routed.success.heading, routed.success.threadId);
    rememberReply(sent.message_id, routed.success.threadId);
  });

  const handleVoice = Effect.fn("Telegram.handleVoice")(function* (
    id: string,
    pairedChat: number,
    message: TelegramMessage,
    target: Exclude<InboundTarget<ThreadId>, { type: "help" }>,
  ) {
    const voice = message.voice;
    if (!voice) return;
    const transcript = yield* Effect.gen(function* () {
      if (
        voice.duration > TelegramVoice.MAX_VOICE_SECONDS ||
        (voice.file_size ?? 0) > TelegramVoice.MAX_VOICE_FILE_BYTES
      ) {
        return yield* Effect.fail("Voice notes can be up to five minutes and 20 MB.");
      }
      const file = yield* call<{ file_path?: string }>("getFile", { file_id: voice.file_id });
      if (!file.file_path) return yield* Effect.fail("Telegram did not return the voice file.");
      const path = file.file_path;
      const audio = yield* Effect.tryPromise({
        try: (signal) => downloadVoice(token, path, signal),
        catch: () => "Could not download the voice note from Telegram.",
      });
      return yield* TelegramVoice.transcribe(audio).pipe(
        Effect.timeoutOrElse({
          duration: "5 minutes",
          orElse: () => Effect.fail("Voice transcription timed out."),
        }),
      );
    }).pipe(Effect.result);

    if (!(yield* settings.getSettings).telegramNotifications) return;
    if (transcript._tag === "Failure") {
      yield* echo(pairedChat, message, transcript.failure);
      return;
    }
    const text = transcript.success;
    if (!text) {
      yield* echo(pairedChat, message, "No speech was recognized in the voice note.");
      return;
    }

    const routed = yield* route(id, target, text).pipe(Effect.result);
    const heading = routed._tag === "Success" ? routed.success.heading : routed.failure;
    const threadId = routed._tag === "Success" ? routed.success.threadId : undefined;
    const characters = Array.from(text);
    for (let index = 0; index < characters.length; index += 1800) {
      const chunk = characters.slice(index, index + 1800).join("");
      const sent = yield* echo(
        pairedChat,
        message,
        index === 0 ? `${heading}\n\n${chunk}` : chunk,
        index === 0 ? threadId : undefined,
      );
      if (threadId !== undefined) rememberReply(sent.message_id, threadId);
    }
  });

  const poll = Effect.gen(function* () {
    if (!(yield* settings.getSettings).telegramNotifications) return;
    const updates = yield* call<Update[]>("getUpdates", {
      offset,
      timeout: 15,
      allowed_updates: ["message", "callback_query"],
    });
    for (const update of updates) {
      if (!(yield* settings.getSettings).telegramNotifications) return;
      if (update.callback_query) yield* answerApproval(update.callback_query, update.update_id);
      const message = update.message;
      if (
        chatId === null &&
        pairCode &&
        message?.text === `/start ${pairCode}` &&
        Number.isSafeInteger(message.chat.id) &&
        message.chat.id > 0 &&
        isPairedPrivateChat(message.chat.id, message)
      ) {
        yield* pairing.fs.writeFileString(pairing.file, String(message.chat.id), { mode: 0o600 });
        chatId = message.chat.id;
        yield* call("sendMessage", {
          chat_id: chatId,
          text: `kotrai notifications connected.\n\n${HELP}`,
        });
      } else if (chatId !== null && message) {
        const id = `telegram:${chatId}:${update.update_id}`;
        const target = inboundTarget(chatId, replyThreads, message);
        if (target !== undefined && message.voice && target.type !== "help") {
          yield* handleVoice(id, chatId, message, target).pipe(
            Effect.catchCause(() =>
              Effect.logWarning("Telegram voice response could not be delivered"),
            ),
          );
        } else if (target !== undefined) {
          yield* handleText(id, chatId, message, target).pipe(
            Effect.catchCause(() => Effect.logWarning("Telegram message could not be delivered")),
          );
        }
      }
      offset = update.update_id + 1;
    }
  });

  yield* forkParked(
    flush.pipe(
      Effect.catchCause(() => Effect.logWarning("Telegram alert delivery failed")),
      Effect.repeat(Schedule.spaced("2 seconds")),
    ),
  );
  yield* forkParked(
    poll.pipe(
      Effect.catchCause(() => Effect.logWarning("Telegram polling failed")),
      Effect.repeat(Schedule.spaced("2 seconds")),
    ),
  );
  return {
    answered: (threadId: ThreadId, runId: string | null) =>
      runId !== null && owned.get(threadId)?.answeredRunId === runId,
    answer: Effect.fn("Telegram.answer")(function* (thread: AgentAwarenessThread) {
      const entry = owned.get(thread.id);
      const runId = answerDue(entry, {
        status: thread.status,
        activityRunStatus: thread.activityRunStatus,
        latestRunId: thread.latestRunId,
        latestRunCompletedAt:
          thread.latestRunCompletedAt == null
            ? null
            : DateTime.toEpochMillis(thread.latestRunCompletedAt),
      });
      if (chatId === null || entry === undefined || runId === null) return;
      if (!(yield* settings.getSettings).telegramNotifications) return;
      const pairedChat = chatId;
      owned.set(thread.id, { ...entry, answeredRunId: runId });
      yield* Effect.gen(function* () {
        const { projection } = yield* threads.getThreadSnapshotWindow(thread.id, { rowLimit: 100 });
        const answer =
          finalAnswer(projection.messages, runId) ?? "Finished without a written answer.";
        const sent = yield* call<{ message_id: number }>("sendMessage", {
          chat_id: pairedChat,
          text: `${thread.title}\n\n${answer}`,
          reply_markup: openButton(thread.id),
        });
        rememberReply(sent.message_id, thread.id);
      }).pipe(
        Effect.onError(() =>
          Effect.sync(() => {
            if (owned.get(thread.id)?.answeredRunId === runId) owned.set(thread.id, entry);
          }),
        ),
      );
    }),
    preferences: settings.getSettings.pipe(
      Effect.map((config) => (chatId !== null && config.telegramNotifications ? config : null)),
    ),
    notify: (notice: Notice) =>
      Effect.sync(() => {
        if (queued.size >= 1000 && !queued.has(notice.threadId)) {
          const oldest = queued.keys().next().value;
          if (oldest !== undefined) queued.delete(oldest);
        }
        queued.set(notice.threadId, notice);
      }),
  };
});
