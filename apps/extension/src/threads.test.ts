import type { OrchestrationV2ShellStreamItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyShellItem } from "./threads.ts";

const project = (repositoryIdentity: unknown) => ({
  id: "p1",
  workspaceRoot: "/repo",
  repositoryIdentity,
});

const item = (fields: object) => fields as unknown as OrchestrationV2ShellStreamItem;

describe("applyShellItem", () => {
  it("keeps the threads when the server follows up with project details only", () => {
    const first = applyShellItem(
      null,
      item({
        kind: "snapshot",
        snapshot: { snapshotSequence: 5, projects: [project(null)], threads: [{ id: "t1" }] },
      }),
    );
    const enriched = applyShellItem(
      first,
      item({
        kind: "snapshot",
        resolvedRepositoryIdentityRoots: ["/repo"],
        snapshot: { snapshotSequence: 5, projects: [project({ canonicalKey: "k" })], threads: [] },
      }),
    );
    expect(enriched?.threads).toEqual([{ id: "t1" }]);
    expect(enriched?.projects[0]?.repositoryIdentity).toEqual({ canonicalKey: "k" });
    expect(applyShellItem(enriched, item({ kind: "synchronized" }))).toBe(enriched);
  });
});
