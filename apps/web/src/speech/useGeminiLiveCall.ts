import { getEnvironmentSpeechStreamUrl } from "@t3tools/client-runtime/voice-input";
import { type ScopedThreadRef, VOICE_LIVE_PATH } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { usePreparedConnection } from "../state/session";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { type LiveFailure, liveSetup } from "./geminiLive.logic";
import { useLiveActions } from "./geminiLiveActions";
import { createLiveAudio } from "./geminiLiveAudio";
import { type LiveSocket, runLiveSession } from "./geminiLiveSession";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import type { VoiceCallPhase } from "./voiceCall.logic";
import { unlockSpeech } from "./useVoiceCall";

/** A voice call answered by Gemini Live. `onFail` fires when it drops, so another voice can take over. */
export function useGeminiLiveCall(input: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly talkToCutIn: boolean;
  readonly onFail: (reason: LiveFailure) => void;
}) {
  const [phase, setPhase] = useState<VoiceCallPhase>("off");
  const [micRecording, setMicRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState("");
  const connection = Option.getOrNull(usePreparedConnection(input.threadRef.environmentId));
  const latest = useRef(input);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- socket and audio callbacks read the latest props
  useEffect(() => {
    latest.current = input;
  });
  // "Current" stays the chat the call began in, so switching chats cannot redirect a confirmed send.
  const startedIn = useRef(input.threadRef);
  const actions = useLiveActions(() => startedIn.current);
  const call = useRef<{ end: () => void; finishTurn: () => void; cutIn: () => void } | null>(null);

  const reset = () => {
    call.current = null;
    setPhase("off");
    setMicRecording(false);
    setLevel(0);
    setHeard("");
  };
  const endCall = useStableCallback(() => {
    call.current?.end();
    reset();
  });

  const startCall = useStableCallback(() => {
    if (call.current) return;
    // The usual voice may take over later, and iOS only speaks if a tap started it.
    unlockSpeech();
    startedIn.current = latest.current.threadRef;
    const abort = new AbortController();
    const drop = (reason: LiveFailure) => {
      call.current?.end();
      reset();
      latest.current.onFail(reason);
    };
    const audio = createLiveAudio({
      getMicrophoneId: chooseRecordingMicrophone,
      onLevel: setLevel,
      onMicrophoneLost: () => drop("unavailable"),
    });
    const connecting = {
      end: () => {
        abort.abort();
        audio.close();
      },
      finishTurn: () => {},
      cutIn: () => {},
    };
    call.current = connecting;
    setPhase("listening");
    if (!connection) return drop("unavailable");
    void runEnvironmentSpeech(getEnvironmentSpeechStreamUrl(connection, VOICE_LIVE_PATH), {
      signal: abort.signal,
    }).then(
      (url) => {
        if (abort.signal.aborted) return;
        call.current = runLiveSession({
          socket: new WebSocket(url) as unknown as LiveSocket,
          audio,
          actions,
          setup: liveSetup(latest.current.threadTitle),
          talkToCutIn: () => latest.current.talkToCutIn,
          onPhase: (next) => {
            setMicRecording(true);
            setPhase(next);
          },
          onHeard: setHeard,
          onFail: (reason) => {
            reset();
            latest.current.onFail(reason);
          },
        });
      },
      () => {
        if (!abort.signal.aborted) drop("unavailable");
      },
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the mic and socket when the composer unmounts mid-call
  useEffect(() => () => call.current?.end(), []);

  return {
    phase,
    micRecording,
    level,
    heard,
    startCall,
    endCall,
    finishTurn: useStableCallback(() => call.current?.finishTurn()),
    cutIn: useStableCallback(() => call.current?.cutIn()),
  };
}
