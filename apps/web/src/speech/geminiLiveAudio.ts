import { decodePcm16, LIVE_OUTPUT_SAMPLE_RATE } from "./geminiLive.logic";
import type { LiveAudio } from "./geminiLiveSession";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { requestMicrophone } from "./requestMicrophone";

/** The microphone and speaker of a live call. Create it inside the tap, or iOS stays silent. */
export function createLiveAudio(input: {
  readonly getMicrophoneId: () => string | Promise<string>;
  readonly onLevel: (level: number) => void;
  readonly onMicrophoneLost: () => void;
}): LiveAudio {
  const context = new AudioContext();
  void context.resume();
  const closed = new AbortController();
  const sources = new Set<AudioBufferSourceNode>();
  let playAt = 0;
  let stream: MediaStream | undefined;
  let worklet: AudioWorkletNode | undefined;

  const audio: LiveAudio = {
    onIdle: null,
    get playing() {
      return sources.size > 0;
    },
    startMic: async (onChunk) => {
      const microphoneId = await input.getMicrophoneId();
      stream = await requestMicrophone(microphoneId, closed.signal);
      await context.audioWorklet.addModule(workletUrl);
      closed.signal.throwIfAborted();
      worklet = new AudioWorkletNode(context, "t3-pcm-capture", {
        channelCount: 1,
        processorOptions: { live: true },
      });
      worklet.port.onmessage = ({ data }: MessageEvent<Float32Array | number | string>) => {
        if (typeof data === "number") input.onLevel(data);
        else if (data instanceof Float32Array) onChunk(data);
      };
      for (const track of stream.getTracks())
        track.addEventListener("ended", input.onMicrophoneLost, { once: true });
      context.createMediaStreamSource(stream).connect(worklet);
      // The processor emits silence, keeping the graph active without microphone playback.
      worklet.connect(context.destination);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet.port.postMessage("start");
    },
    play: (base64) => {
      const samples = decodePcm16(base64);
      if (samples.length === 0) return;
      const buffer = context.createBuffer(1, samples.length, LIVE_OUTPUT_SAMPLE_RATE);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        sources.delete(source);
        if (sources.size === 0) audio.onIdle?.();
      };
      sources.add(source);
      playAt = Math.max(context.currentTime, playAt);
      source.start(playAt);
      playAt += buffer.duration;
    },
    stopPlayback: () => {
      for (const source of sources) {
        source.onended = null;
        source.stop();
      }
      sources.clear();
      playAt = 0;
    },
    close: () => {
      if (closed.signal.aborted) return;
      closed.abort();
      audio.stopPlayback();
      worklet?.disconnect();
      worklet?.port.close();
      stream?.getTracks().forEach((track) => track.stop());
      void context.close();
      input.onLevel(0);
    },
  };
  return audio;
}
