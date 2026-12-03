import { describe, expect, it, vi } from "vite-plus/test";

import { decodePcm16, encodePcm16, type LiveActions, runLiveTool } from "./geminiLive.logic";
import { type LiveAudio, type LiveSocket, runLiveSession } from "./geminiLiveSession";

function fakeActions(): LiveActions {
  return {
    readUpdates: vi.fn(async () => ({ updates: [] })),
    readThread: vi.fn(async () => ({ latestReply: "Done." })),
    sendMessage: vi.fn(async () => ({ sent: true })),
    startThread: vi.fn(async () => ({ started: true })),
    quizOnNoteSheet: vi.fn(async () => ({ started: true })),
  };
}

describe("Gemini Live tools", () => {
  it.each([
    ["read_updates", {}, "readUpdates", []],
    ["read_thread", { thread_id: "e:t" }, "readThread", ["e:t"]],
    ["send_message", { thread_id: "e:t", message: " Ship it " }, "sendMessage", ["e:t", "Ship it"]],
    ["start_thread", { project: "kotrai", message: "Fix it" }, "startThread", ["kotrai", "Fix it"]],
    ["quiz_on_note_sheet", { topic: "limits" }, "quizOnNoteSheet", ["limits"]],
    ["quiz_on_note_sheet", {}, "quizOnNoteSheet", [undefined]],
  ] as const)("maps %s onto kotrai", async (name, args, action, expected) => {
    const actions = fakeActions();
    await runLiveTool({ name, args }, actions);
    expect(actions[action]).toHaveBeenCalledWith(...expected);
  });

  it("answers with an error instead of acting on a bad call", async () => {
    const actions = fakeActions();
    expect(
      await runLiveTool({ name: "send_message", args: { thread_id: "e:t" } }, actions),
    ).toEqual({ error: "send_message needs message." });
    expect(await runLiveTool({ name: "delete_everything" }, actions)).toEqual({
      error: "There is no tool called delete_everything.",
    });
    expect(actions.sendMessage).not.toHaveBeenCalled();
    actions.readUpdates = async () => {
      throw new Error("offline");
    };
    expect(await runLiveTool({ name: "read_updates" }, actions)).toEqual({ error: "offline" });
  });

  it("carries audio as 16-bit samples, clipping what is too loud", () => {
    expect([...decodePcm16(encodePcm16(new Float32Array([0, 0.5, -2])))]).toEqual([
      0,
      expect.closeTo(0.5, 3),
      -1,
    ]);
  });
});

function startSession(options: { talkToCutIn?: boolean } = {}) {
  const sent: unknown[] = [];
  const socket: LiveSocket = {
    send: (data) => void sent.push(JSON.parse(data)),
    close: vi.fn(),
    onmessage: null,
    onclose: null,
  };
  let hear = (_pcm: Float32Array) => {};
  const audio = {
    playing: false as boolean,
    onIdle: null as (() => void) | null,
    startMic: vi.fn(async (onChunk: (pcm: Float32Array) => void) => void (hear = onChunk)),
    play: vi.fn(() => void (audio.playing = true)),
    stopPlayback: vi.fn(() => void (audio.playing = false)),
    close: vi.fn(),
  } satisfies LiveAudio;
  const actions = fakeActions();
  const failed = vi.fn();
  const phases: string[] = [];
  const session = runLiveSession({
    socket,
    audio,
    actions,
    setup: { setup: {} },
    talkToCutIn: () => options.talkToCutIn ?? true,
    onPhase: (phase) => phases.push(phase),
    onHeard: () => {},
    onFail: failed,
  });
  const receive = (message: unknown) => socket.onmessage?.({ data: JSON.stringify(message) });
  const connect = () => {
    receive({ kotrai: { type: "ready" } });
    receive({ setupComplete: {} });
  };
  return {
    session,
    socket,
    audio,
    actions,
    sent,
    failed,
    phases,
    receive,
    connect,
    hear: () => hear(new Float32Array([0.1])),
  };
}

const speech = {
  serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] } },
};

describe("Gemini Live call", () => {
  it.each([
    [[{ kotrai: { type: "failed", reason: "quota" } }], "quota"],
    [[{ kotrai: { type: "failed", reason: "no-key" } }], "no-key"],
    // Google warns before it ends a connection at its time limit.
    [[{ goAway: {} }, { kotrai: { type: "failed", reason: "unavailable" } }], "time-limit"],
    [[], "unavailable"],
  ] as const)("hands the call back once when it drops: %j", (messages, reason) => {
    const call = startSession();
    call.connect();
    for (const message of messages) call.receive(message);
    call.socket.onclose?.();
    expect(call.failed.mock.calls).toEqual([[reason]]);
    expect(call.audio.close).toHaveBeenCalled();
  });

  it("gives up on a call Gemini never sets up, but not on a quiet one", () => {
    vi.useFakeTimers();
    try {
      const stalled = startSession();
      stalled.receive({ kotrai: { type: "ready" } });
      const quiet = startSession();
      quiet.connect();
      vi.advanceTimersByTime(60_000);
      expect(stalled.failed.mock.calls).toEqual([["unavailable"]]);
      expect(quiet.failed).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not hand back a call the caller ended", () => {
    const call = startSession();
    call.connect();
    call.session.end();
    call.socket.onclose?.();
    expect(call.failed).not.toHaveBeenCalled();
    expect(call.socket.close).toHaveBeenCalled();
    expect(call.audio.close).toHaveBeenCalled();
  });

  it("sends setup once the relay is ready, then the mic, and plays replies", () => {
    const call = startSession({ talkToCutIn: false });
    call.connect();
    call.hear();
    call.receive(speech);
    // Without talk-over, the mic is held while Gemini speaks.
    call.hear();
    expect(call.sent).toEqual([
      { setup: {} },
      { realtimeInput: { audio: { data: expect.any(String), mimeType: "audio/pcm;rate=16000" } } },
    ]);
    expect(call.audio.play).toHaveBeenCalledOnce();
    expect(call.phases.at(-1)).toBe("speaking");
    call.receive({ serverContent: { interrupted: true } });
    expect(call.audio.stopPlayback).toHaveBeenCalled();
    expect(call.phases.at(-1)).toBe("listening");
  });

  it("stays quiet for the rest of a reply the caller cut off", () => {
    const call = startSession();
    call.connect();
    call.receive(speech);
    call.session.cutIn();
    call.receive(speech);
    expect(call.audio.play).toHaveBeenCalledOnce();
    call.receive({ serverContent: { turnComplete: true } });
    call.receive(speech);
    expect(call.audio.play).toHaveBeenCalledTimes(2);
  });

  it("answers tool calls, except ones Gemini withdrew", async () => {
    const call = startSession();
    let finishRead = (_result: Record<string, unknown>) => {};
    call.actions.readThread = () => new Promise((resolve) => (finishRead = resolve));
    call.connect();
    call.receive({
      toolCall: {
        functionCalls: [
          { id: "1", name: "read_thread", args: { thread_id: "e:t" } },
          { id: "2", name: "read_updates" },
        ],
      },
    });
    call.receive({ toolCallCancellation: { ids: ["1"] } });
    finishRead({ latestReply: "Done." });
    await call.session.settled();
    expect(call.sent.slice(1)).toEqual([
      {
        toolResponse: {
          functionResponses: [{ id: "2", name: "read_updates", response: { updates: [] } }],
        },
      },
    ]);
  });
});
