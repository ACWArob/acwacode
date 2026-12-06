import { EnvironmentId, type PeerLinkSummary } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { planLinkedPairings } from "./linkedPairing.ts";

const server = EnvironmentId.make("environment:server");
const mac = EnvironmentId.make("environment:mac");

const link = (overrides: Partial<PeerLinkSummary> = {}): PeerLinkSummary => ({
  environmentId: mac,
  label: "Mac",
  urls: ["https://mac.example.ts.net"],
  access: "full-access",
  linkedAt: DateTime.makeUnsafe(0),
  expiresAt: DateTime.makeUnsafe(Date.UTC(2100, 0, 1)),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
  ...overrides,
});

describe("planLinkedPairings", () => {
  it("pairs a full-access linked machine this client does not know yet", () => {
    const plan = planLinkedPairings({
      hosts: [{ environmentId: server, links: [link()] }],
      known: new Set([server]),
      records: {},
    });
    expect(plan.pair.map(({ via, link }) => [via, link.environmentId])).toEqual([[server, mac]]);
    expect(plan.remove).toEqual([]);
  });

  it("leaves alone machines it already knows and links below full access", () => {
    const plan = planLinkedPairings({
      hosts: [
        {
          environmentId: server,
          links: [
            link(),
            link({ environmentId: EnvironmentId.make("environment:box"), access: "auto" }),
            link({ environmentId: EnvironmentId.make("environment:old"), status: "expired" }),
          ],
        },
      ],
      known: new Set([server, mac]),
      records: {},
    });
    expect(plan.pair).toEqual([]);
    expect(plan.records).toEqual({});
  });

  it("removes a machine it paired once the link to it is gone", () => {
    const plan = planLinkedPairings({
      hosts: [{ environmentId: server, links: [] }],
      known: new Set([server, mac]),
      records: { [mac]: { via: server } },
    });
    expect(plan.remove).toEqual([mac]);
    expect(plan.records).toEqual({});
  });

  it("keeps a paired machine while the environment it came through is not loaded", () => {
    const plan = planLinkedPairings({
      hosts: [],
      known: new Set([server, mac]),
      records: { [mac]: { via: server } },
    });
    expect(plan.remove).toEqual([]);
    expect(plan.records).toEqual({ [mac]: { via: server } });
  });

  it("does not pair again a machine the user removed, until the link is made again", () => {
    const removed = planLinkedPairings({
      hosts: [{ environmentId: server, links: [link()] }],
      known: new Set([server]),
      records: { [mac]: { via: server } },
    });
    expect(removed.pair).toEqual([]);
    expect(removed.records).toEqual({ [mac]: { via: server, dismissed: true } });

    const unlinked = planLinkedPairings({
      hosts: [{ environmentId: server, links: [] }],
      known: new Set([server]),
      records: removed.records,
    });
    expect(unlinked.remove).toEqual([]);
    expect(unlinked.records).toEqual({});
  });
});
