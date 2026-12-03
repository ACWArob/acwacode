import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { agentsMayUseCodex, expiringSpareReset } from "./PlanUsage.logic";

const NOW = Date.parse("2026-12-11T00:00:00.000Z");
const hoursFromNow = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

function limits(session: number, weekly: number, weeklyResetsIn = 100): ServerProviderUsageLimits {
  return {
    checkedAt: hoursFromNow(-1),
    windows: [
      { id: "primary", kind: "session", label: "Session", usedPercent: session },
      {
        id: "secondary",
        kind: "weekly",
        label: "Weekly",
        usedPercent: weekly,
        resetsAt: hoursFromNow(weeklyResetsIn),
      },
    ],
  };
}

describe("agentsMayUseCodex", () => {
  it.each([
    [49.9, 74.9, true],
    [50, 10, false],
    [10, 75, false],
  ])("5-hour %s%%, weekly %s%% → %s", (session, weekly, allowed) => {
    expect(agentsMayUseCodex(limits(session, weekly))).toBe(allowed);
  });

  it("stops when usage is unknown", () => {
    expect(agentsMayUseCodex(null)).toBe(false);
  });
});

describe("expiringSpareReset", () => {
  const resets = [
    { id: "later", label: "Later", expiresAt: hoursFromNow(47) },
    { id: "soon", label: "Soon", expiresAt: hoursFromNow(20.5) },
    { id: "gone", label: "Gone", expiresAt: hoursFromNow(-1) },
    { id: "undated", label: "Undated" },
  ];

  it("picks the soonest reset expiring within 48 hours", () => {
    expect(expiringSpareReset(resets, limits(0, 81), NOW)).toMatchObject({
      reset: { id: "soon" },
      hoursLeft: 20,
    });
  });

  it.each([
    ["weekly at 80%", resets, limits(0, 80)],
    ["weekly already rolled over", resets, limits(0, 95, -1)],
    [
      "nothing within 48 hours",
      [{ id: "far", label: "Far", expiresAt: hoursFromNow(49) }],
      limits(0, 95),
    ],
    ["no reading", resets, null],
  ])("stays quiet: %s", (_name, spareResets, usage) => {
    expect(expiringSpareReset(spareResets, usage, NOW)).toBeNull();
  });
});
