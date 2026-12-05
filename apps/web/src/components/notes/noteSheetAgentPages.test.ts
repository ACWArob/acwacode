import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { detectNoteSheetAgentPages } from "./noteSheetAgentPages";

const { base, runId } = makeStreamingTimelineFixture();

const pages = (revision: number) => ({
  threadId: "streaming-thread",
  firstPageIndex: 1,
  pageCount: 2,
  revision,
});

const addPage = (
  id: string,
  second: number,
  revision: number,
  status: "completed" | "running" = "completed",
): { readonly item: OrchestrationV2TurnItem } => ({
  item: {
    ...base(id, runId, second),
    status,
    type: "dynamic_tool",
    toolName: "mcp__t3-code__note_sheet_add_page",
    input: {},
    ...(status === "completed" ? { output: { noteSheetPages: pages(revision) } } : {}),
  },
});

describe("detectNoteSheetAgentPages", () => {
  it("takes calls already completed when the thread loads as the baseline", () => {
    const first = detectNoteSheetAgentPages(undefined, [addPage("old", 1, 1)]);
    expect(first.pages).toEqual([]);
    const again = detectNoteSheetAgentPages(first.watch, [addPage("old", 1, 1)]);
    expect(again.pages).toEqual([]);
    expect(again.watch).toBe(first.watch);
  });

  it("reports a call once, when it completes after the baseline", () => {
    const { watch } = detectNoteSheetAgentPages(undefined, [addPage("old", 1, 1)]);
    const running = detectNoteSheetAgentPages(watch, [
      addPage("old", 1, 1),
      addPage("new", 5, 0, "running"),
    ]);
    expect(running.pages).toEqual([]);
    const done = detectNoteSheetAgentPages(running.watch, [
      addPage("old", 1, 1),
      addPage("new", 6, 2),
    ]);
    expect(done.pages).toEqual([pages(2)]);
    expect(detectNoteSheetAgentPages(done.watch, [addPage("new", 6, 2)]).pages).toEqual([]);
  });

  it("ignores earlier history paged in after the baseline", () => {
    const { watch } = detectNoteSheetAgentPages(undefined, [addPage("recent", 9, 3)]);
    expect(
      detectNoteSheetAgentPages(watch, [addPage("older", 2, 1), addPage("recent", 9, 3)]).pages,
    ).toEqual([]);
  });
});
