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
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { requiredScopesForRpcCall } from "../auth/RpcAuthorization.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import {
  canPing,
  isPairedPrivateChat,
  isQuiet,
  replyTarget,
  voiceTarget,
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

  const handleVoice = Effect.fn("Telegram.handleVoice")(function* (
    id: string,
    pairedChat: number,
    message: TelegramMessage,
  ) {
    const voice = message.voice;
    const target = voiceTarget(pairedChat, replyThreads, message);
    if (!voice || !target) return;
    const echo = (text: string) =>
      call<{ message_id: number }>("sendMessage", {
        chat_id: pairedChat,
        text,
        ...(message.message_id === undefined
          ? {}
          : {
              reply_parameters: {
                message_id: message.message_id,
                allow_sending_without_reply: true,
              },
            }),
      });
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
      yield* echo(transcript.failure);
      return;
    }
    const text = transcript.success;
    if (!text) {
      yield* echo("No speech was recognized in the voice note.");
      return;
    }

    const route = yield* Effect.gen(function* () {
      switch (target.type) {
        case "unknown-reply":
          return yield* Effect.fail(
            "The replied-to message has no active thread link. Send the note on its own to start a thread.",
          );
        case "reply":
          if (yield* sendReply(id, target.thread, text)) return target.thread;
          return yield* Effect.fail("The Telegram chat cannot send messages to that thread.");
        case "new":
          return yield* TelegramVoice.launchVoiceThread(id, text, voiceProjectId);
      }
    }).pipe(
      Effect.mapError((error) =>
        typeof error === "string" ? error : "Could not send the transcript to kotrai.",
      ),
      Effect.result,
    );
    const heading = route._tag === "Success" ? "Transcript sent to kotrai" : route.failure;
    const characters = Array.from(text);
    for (let index = 0; index < characters.length; index += 1800) {
      const chunk = characters.slice(index, index + 1800).join("");
      const sent = yield* echo(index === 0 ? `${heading}\n\n${chunk}` : chunk);
      if (route._tag === "Success") rememberReply(sent.message_id, route.success);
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
        yield* call("sendMessage", { chat_id: chatId, text: "kotrai notifications connected." });
      }
      if (chatId !== null && message && isPairedPrivateChat(chatId, message)) {
        const id = `telegram:${chatId}:${update.update_id}`;
        if (message.voice) {
          yield* handleVoice(id, chatId, message).pipe(
            Effect.catch(() => Effect.logWarning("Telegram voice response could not be delivered")),
          );
        } else {
          const threadId = replyTarget(chatId, replyThreads, message);
          if (threadId && message.text) {
            yield* sendReply(id, threadId, message.text).pipe(
              Effect.catchCause(() => Effect.logWarning("Telegram reply could not be delivered")),
            );
          }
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
