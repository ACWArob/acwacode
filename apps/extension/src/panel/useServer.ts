import {
  type AgentBrowserState,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
  type ServerConfig,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { HostState } from "../host.ts";
import { readSession, SESSION } from "../messages.ts";
import {
  type ConnectionStatus,
  keepConnected,
  loadPairing,
  onPairingChange,
  type Pairing,
  type ServerClient,
} from "../server.ts";
import { applyShellItem } from "../threads.ts";
import { applyThreadItem, emptyThreadView, type ThreadView } from "./chat.ts";

/** `undefined` while storage is still being read. */
export function usePairing() {
  const [pairing, setPairing] = useState<Pairing | null>();
  useEffect(() => {
    const load = () => void loadPairing().then(setPairing);
    load();
    return onPairingChange(load);
  }, []);
  return pairing;
}

export interface Server {
  readonly status: ConnectionStatus;
  readonly client: ServerClient | null;
  readonly config: ServerConfig | null;
  readonly shell: OrchestrationV2ShellSnapshot | null;
  readonly state: AgentBrowserState;
  readonly setState: (state: AgentBrowserState) => void;
  readonly refresh: () => Promise<void>;
}

const NO_STATE: AgentBrowserState = { plans: [], tasks: [] };

export function useServer(pairing: Pairing): Server {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [client, setClient] = useState<ServerClient | null>(null);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [shell, setShell] = useState<OrchestrationV2ShellSnapshot | null>(null);
  const [state, setState] = useState(NO_STATE);

  useEffect(() => {
    const fiber = Effect.runFork(
      keepConnected(
        pairing,
        Effect.fn(function* (current) {
          setConfig(yield* current[WS_METHODS.serverGetConfig]({}));
          setState(yield* current[WS_METHODS.agentBrowserGetState]({}));
          setClient(() => current);
          setStatus("connected");
          yield* Effect.addFinalizer(() => Effect.sync(() => setClient(null)));
          let latest: OrchestrationV2ShellSnapshot | null = null;
          yield* current[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({}).pipe(
            Stream.runForEach((item) =>
              Effect.sync(() => {
                latest = applyShellItem(latest, item);
                setShell(latest);
              }),
            ),
          );
        }),
        setStatus,
      ),
    );
    return () => void Effect.runPromise(Fiber.interrupt(fiber));
  }, [pairing]);

  const refresh = useCallback(async () => {
    if (client) setState(await Effect.runPromise(client[WS_METHODS.agentBrowserGetState]({})));
  }, [client]);

  return { status, client, config, shell, state, setState, refresh };
}

// A streaming reply changes many times a frame; painting each change would be wasted work.
const PAINT_EVERY = "80 millis";

/** A thread's latest messages, live as they stream. */
export function useThread(client: ServerClient | null, threadId: ThreadId | null) {
  const [shown, setShown] = useState<{ threadId: ThreadId; view: ThreadView; error: string }>();
  useEffect(() => {
    if (!client || !threadId) return;
    let view = emptyThreadView;
    const paint = (error: string) => setShown({ threadId, view, error });
    const fiber = Effect.runFork(
      client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
        threadId,
        acceptBoundedSnapshot: true,
      }).pipe(
        Stream.groupedWithin(500, PAINT_EVERY),
        Stream.runForEach((items) =>
          Effect.sync(() => {
            for (const item of items) view = applyThreadItem(view, item);
            paint("");
          }),
        ),
        Effect.tapError(() => Effect.sync(() => paint("Could not load this chat. Retrying…"))),
        Effect.retry(Schedule.spaced("3 seconds")),
      ),
    );
    return () => void Effect.runPromise(Fiber.interrupt(fiber));
  }, [client, threadId]);
  return shown?.threadId === threadId ? shown : undefined;
}

let hostState: HostState | undefined;

const subscribeHost = (changed: () => void) => {
  const read = () =>
    void readSession<HostState>(SESSION.host).then((next) => {
      hostState = next;
      changed();
    });
  read();
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area === "session" && SESSION.host in changes) read();
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
};

export const useHostState = () => useSyncExternalStore(subscribeHost, () => hostState);
