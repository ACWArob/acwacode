import { describe, expect, it } from "vite-plus/test";

import { suggestLanes } from "./lanes.ts";

describe("suggestLanes", () => {
  it("makes one lane per site, keeping shared context and follow-on sentences", () => {
    expect(
      suggestLanes(
        "Use my work email.\n- Sign up on example.com/join. Pick the free tier.\n- Post on news.org",
      ),
    ).toEqual([
      {
        name: "example.com",
        instructions: "Use my work email. Sign up on example.com/join. Pick the free tier.",
        owns: ["example.com"],
      },
      { name: "news.org", instructions: "Use my work email. Post on news.org", owns: ["news.org"] },
    ]);
  });

  it("splits localhost by page, since one port serves many", () => {
    expect(
      suggestLanes("Fill http://localhost:8123/form-a then fill localhost:8123/form-b.").map(
        (lane) => lane.owns,
      ),
    ).toEqual([["localhost:8123/form-a"], ["localhost:8123/form-b"]]);
  });

  it("offers one unowned lane when no site is named", () => {
    expect(suggestLanes("Find me a flight")).toEqual([
      { name: "Lane 1", instructions: "Find me a flight", owns: [] },
    ]);
    expect(suggestLanes("  ")).toEqual([]);
  });
});
