import { applyShellStreamEvent } from "@t3tools/client-runtime/state/shell";
import {
  type AgentBrowserState,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ServerConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
                if (item.kind === "snapshot") latest = item.snapshot;
                else if (
                  latest &&
                  item.kind !== "synchronized" &&
                  item.kind !== "snapshot-required"
                )
                  latest = applyShellStreamEvent(latest, item);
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

/** The thread's messages, refetched when the shell says the thread changed. */
export function useProjection(client: ServerClient | null, thread: OrchestrationV2ThreadShell) {
  const [projection, setProjection] = useState<OrchestrationV2ThreadProjection>();
  const version = DateTime.toEpochMillis(thread.updatedAt);
  const threadId = thread.id;
  useEffect(() => {
    if (!client) return;
    // A streaming reply changes the thread many times a second; one fetch a second is enough.
    const timer = setTimeout(() => {
      void Effect.runPromise(
        client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({ threadId }),
      ).then(setProjection, () => undefined);
    }, 1_000);
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new version is what asks for a refetch
  }, [client, threadId, version]);
  return projection;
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
