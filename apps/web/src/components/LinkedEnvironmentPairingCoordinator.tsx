import {
  type LinkedPairingRecords,
  planLinkedPairings,
} from "@t3tools/client-runtime/linked-pairing";
import { AuthAccessWriteScope, type EnvironmentId, type PeerLinkSummary } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { connectPairing } from "~/connection/onboarding";
import { useEnvironments } from "~/state/environments";
import { peerLinkEnvironment, usePeerLinkHosts } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

const RECORDS_KEY = "t3code:linked-pairings:v1";

function readRecords(): LinkedPairingRecords {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECORDS_KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as LinkedPairingRecords) : {};
  } catch {
    return {};
  }
}

function writeRecords(records: LinkedPairingRecords) {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    // Without storage, a removed link's machine stays until the user removes it.
  }
}

// Shared by every host, so two environments linking the same machine pair it once. A failed
// attempt is not retried until reload, so an unreachable machine never piles up unused codes.
const attempted = new Set<EnvironmentId>();

/**
 * Pairing one environment reaches every machine it links to with full access: this client
 * asks it for a pairing there and saves that machine like one paired by hand. A link that
 * goes away takes its machine off this client again.
 */
export function LinkedEnvironmentPairingCoordinator() {
  const hosts = usePeerLinkHosts();
  const managing = useEnvironmentsWithScope(hosts, AuthAccessWriteScope);
  const { environments, isReady } = useEnvironments();
  // Before the saved list loads, every paired machine would look removed by the user.
  if (!isReady) return null;
  const known = new Set(environments.map((environment) => environment.environmentId));
  return hosts
    .filter((host) => managing.has(host.environmentId))
    .map((host) => (
      <LinkedHostPairing key={host.environmentId} hostId={host.environmentId} known={known} />
    ));
}

function LinkedHostPairing(props: {
  readonly hostId: EnvironmentId;
  readonly known: ReadonlySet<EnvironmentId>;
}) {
  const links = useEnvironmentQuery(
    peerLinkEnvironment.list({ environmentId: props.hostId, input: {} }),
  ).data?.links;
  const pairClient = useAtomCommand(peerLinkEnvironment.pairClient, { reportFailure: false });
  const connect = useAtomCommand(connectPairing, { reportFailure: false });
  const remove = useAtomCommand(environmentCatalog.remove, { reportFailure: false });

  const pairOne = async (link: PeerLinkSummary) => {
    const granted = await pairClient({
      environmentId: props.hostId,
      input: { environmentId: link.environmentId },
    });
    if (granted._tag === "Failure") return;
    // The code is spent only by an address that answers as that machine.
    for (const host of granted.value.urls) {
      const connected = await connect({
        host,
        pairingCode: granted.value.credential,
        expectedEnvironmentId: link.environmentId,
      });
      if (connected._tag === "Success") {
        writeRecords({ ...readRecords(), [link.environmentId]: { via: props.hostId } });
        return;
      }
    }
  };

  const reconcile = useEffectEvent((loaded: ReadonlyArray<PeerLinkSummary>, knownIds: string) => {
    const plan = planLinkedPairings({
      hosts: [{ environmentId: props.hostId, links: loaded }],
      known: new Set(knownIds.split("\n") as EnvironmentId[]),
      records: readRecords(),
    });
    writeRecords(plan.records);
    for (const environmentId of plan.remove) void remove(environmentId);
    for (const { link } of plan.pair) {
      if (attempted.has(link.environmentId)) continue;
      attempted.add(link.environmentId);
      void pairOne(link);
    }
  });

  const knownKey = [...props.known].toSorted().join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pairs and forgets saved environments, outside React, as the server's link list changes
  useEffect(() => {
    if (links !== undefined) reconcile(links, knownKey);
  }, [links, knownKey]);
  return null;
}
