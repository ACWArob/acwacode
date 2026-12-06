import type { EnvironmentId, PeerLinkSummary } from "@t3tools/contracts";

/**
 * A machine this client paired because an environment it reaches links to it with full
 * access. `dismissed` marks one the user removed, so it is not paired again until that
 * link goes away and comes back.
 */
export interface LinkedPairingRecord {
  readonly via: EnvironmentId;
  readonly dismissed?: true;
}

export type LinkedPairingRecords = Readonly<Record<string, LinkedPairingRecord>>;

export interface LinkedPairingHost {
  readonly environmentId: EnvironmentId;
  readonly links: ReadonlyArray<PeerLinkSummary>;
}

export interface LinkedPairingPlan {
  readonly pair: ReadonlyArray<{ readonly via: EnvironmentId; readonly link: PeerLinkSummary }>;
  readonly remove: ReadonlyArray<EnvironmentId>;
  readonly records: LinkedPairingRecords;
}

/**
 * What to pair and forget so this client reaches every machine its environments link to
 * with full access. `hosts` holds only environments whose link list loaded, so one that is
 * offline never makes its machines disappear.
 */
export function planLinkedPairings(input: {
  readonly hosts: ReadonlyArray<LinkedPairingHost>;
  readonly known: ReadonlySet<EnvironmentId>;
  readonly records: LinkedPairingRecords;
}): LinkedPairingPlan {
  const loaded = new Set(input.hosts.map((host) => host.environmentId));
  const offered = new Map<EnvironmentId, { via: EnvironmentId; link: PeerLinkSummary }>();
  for (const host of input.hosts) {
    for (const link of host.links) {
      if (link.access !== "full-access" || link.status === "expired") continue;
      if (link.environmentId === host.environmentId || offered.has(link.environmentId)) continue;
      offered.set(link.environmentId, { via: host.environmentId, link });
    }
  }

  const records: Record<string, LinkedPairingRecord> = {};
  const remove: EnvironmentId[] = [];
  for (const [id, record] of Object.entries(input.records)) {
    const environmentId = id as EnvironmentId;
    if (!loaded.has(record.via)) {
      records[id] = record;
    } else if (!offered.has(environmentId)) {
      if (record.dismissed !== true && input.known.has(environmentId)) remove.push(environmentId);
    } else if (record.dismissed !== true && !input.known.has(environmentId)) {
      records[id] = { via: record.via, dismissed: true };
    } else {
      records[id] = record;
    }
  }

  const pair = [...offered.entries()]
    .filter(([id]) => !input.known.has(id) && input.records[id] === undefined)
    .map(([, offer]) => offer);
  return { pair, remove, records };
}
