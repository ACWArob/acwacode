import type { VoiceLiveRelayMessage } from "@t3tools/contracts";

import {
  encodePcm16,
  LIVE_INPUT_MIME,
  type LiveActions,
  type LiveFailure,
  type LiveToolCall,
  runLiveTool,
} from "./geminiLive.logic";

export interface LiveSocket {
  send(data: string): void;
  close(): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
}

export interface LiveAudio {
  readonly playing: boolean;
  /** Called when the last queued reply audio has played. */
  onIdle: (() => void) | null;
  startMic(onChunk: (pcm: Float32Array) => void): Promise<void>;
  play(base64: string): void;
  stopPlayback(): void;
  close(): void;
}

export type LivePhase = "listening" | "waiting" | "speaking";

const SETUP_TIMEOUT_MS = 15_000;

interface LiveServerMessage {
  readonly kotrai?: VoiceLiveRelayMessage["kotrai"];
  readonly setupComplete?: object;
  readonly serverContent?: {
    readonly modelTurn?: {
      readonly parts?: ReadonlyArray<{ readonly inlineData?: { readonly data?: string } }>;
    };
    readonly inputTranscription?: { readonly text?: string };
    readonly interrupted?: boolean;
    readonly turnComplete?: boolean;
  };
  readonly toolCall?: {
    readonly functionCalls?: ReadonlyArray<LiveToolCall & { readonly id: string }>;
  };
  readonly toolCallCancellation?: { readonly ids?: ReadonlyArray<string> };
  readonly goAway?: object;
}

/** One Gemini Live call over the relay socket. `onFail` fires once, only if the call drops. */
export function runLiveSession(input: {
  readonly socket: LiveSocket;
  readonly audio: LiveAudio;
  readonly actions: LiveActions;
  readonly setup: object;
  readonly talkToCutIn: () => boolean;
  readonly onPhase: (phase: LivePhase) => void;
  readonly onHeard: (text: string) => void;
  readonly onFail: (reason: LiveFailure) => void;
}) {
  const { socket, audio } = input;
  const send = (message: object) => socket.send(JSON.stringify(message));
  let over = false;
  let timeLimit = false;
  // Set after a cut-in: the rest of that reply is still on its way.
  let muted = false;
  let replying = false;
  let heard = "";
  const withdrawn = new Set<string>();
  const running = new Set<Promise<void>>();

  const end = () => {
    if (over) return false;
    over = true;
    clearTimeout(setupDeadline);
    audio.onIdle = null;
    audio.close();
    socket.close();
    return true;
  };
  const fail = (reason: LiveFailure) => {
    if (end()) input.onFail(timeLimit ? "time-limit" : reason);
  };

  const setupDeadline = setTimeout(() => fail("unavailable"), SETUP_TIMEOUT_MS);

  const answer = async (call: LiveToolCall & { readonly id: string }) => {
    const response = await runLiveTool(call, input.actions);
    if (over || withdrawn.has(call.id)) return;
    send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response }] } });
  };

  audio.onIdle = () => input.onPhase("listening");
  socket.onclose = () => fail("unavailable");
  socket.onmessage = ({ data }) => {
    if (over || typeof data !== "string") return;
    const message = JSON.parse(data) as LiveServerMessage;
    if (message.kotrai) {
      if (message.kotrai.type === "ready") send(input.setup);
      else fail(message.kotrai.reason);
    }
    if (message.setupComplete) {
      clearTimeout(setupDeadline);
      void audio
        .startMic((pcm) => {
          // Without talk-over, Gemini must not hear the room while it speaks.
          if (over || (audio.playing && !input.talkToCutIn())) return;
          send({ realtimeInput: { audio: { data: encodePcm16(pcm), mimeType: LIVE_INPUT_MIME } } });
        })
        .then(
          () => {
            if (!over) input.onPhase("listening");
          },
          () => fail("unavailable"),
        );
    }
    if (message.goAway) timeLimit = true;
    const content = message.serverContent;
    if (content?.inputTranscription?.text) {
      heard += content.inputTranscription.text;
      input.onHeard(heard);
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      replying = true;
      heard = "";
      if (muted || !part.inlineData?.data) continue;
      audio.play(part.inlineData.data);
      input.onPhase("speaking");
    }
    if (content?.interrupted) {
      audio.stopPlayback();
      muted = replying = false;
      input.onPhase("listening");
    }
    if (content?.turnComplete) {
      muted = replying = false;
      if (!audio.playing) input.onPhase("listening");
    }
    for (const id of message.toolCallCancellation?.ids ?? []) withdrawn.add(id);
    for (const call of message.toolCall?.functionCalls ?? []) {
      input.onPhase("waiting");
      const task: Promise<void> = answer(call).finally(() => running.delete(task));
      running.add(task);
    }
  };

  return {
    end: () => void end(),
    /** The caller is done talking; Gemini need not wait for silence. */
    finishTurn: () => {
      if (!over) send({ realtimeInput: { audioStreamEnd: true } });
    },
    cutIn: () => {
      muted = replying;
      audio.stopPlayback();
      input.onPhase("listening");
    },
    /** Resolves once the tool calls in flight have been answered. */
    settled: () => Promise.all(running),
  };
}
