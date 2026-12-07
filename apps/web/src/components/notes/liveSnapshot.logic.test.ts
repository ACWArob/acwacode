import { describe, expect, it } from "vite-plus/test";

import {
  chooseLiveSnapshot,
  sendsLiveSnapshot,
  liveSnapshotCaption,
  liveSnapshotFileName,
  LIVE_SNAPSHOT_MAX_AGE_MS,
  noteCopyIdOf,
  withNoteCopy,
} from "./liveSnapshot.logic";

const snapshot = { pageIndex: 3, device: "iPad", ageMs: 3_000 };

describe("chooseLiveSnapshot", () => {
  it.each([
    ["check my work uses the page on screen", "check my work", snapshot, snapshot],
    ["naming the page on screen uses it", "is page 4 right?", snapshot, snapshot],
    ["naming another page falls back", "check page 2", snapshot, null],
    ["a message that asks nothing falls back", "thanks", snapshot, null],
    ["no snapshot falls back", "check my work", null, null],
    [
      "a snapshot older than 10 minutes falls back",
      "check my work",
      { ...snapshot, ageMs: LIVE_SNAPSHOT_MAX_AGE_MS + 1 },
      null,
    ],
  ])("%s", (_name, text, input, expected) => {
    expect(chooseLiveSnapshot(text, input)).toEqual(expected);
  });
});

describe("liveSnapshotCaption", () => {
  it("round-trips the label through the file name", () => {
    const name = liveSnapshotFileName(snapshot);
    expect(name.startsWith("notes-page-4")).toBe(true);
    expect(liveSnapshotCaption(name)).toBe("iPad page 4 · 3s ago");
    expect(liveSnapshotCaption("notes-page-4.png")).toBeNull();
  });

  it("carries the kept copy's id without changing the label", () => {
    const live = withNoteCopy(liveSnapshotFileName(snapshot), "1796671061459-check");
    expect(liveSnapshotCaption(live)).toBe("iPad page 4 · 3s ago");
    expect(noteCopyIdOf(live)).toBe("1796671061459-check");
    expect(noteCopyIdOf(withNoteCopy("notes-page-2.png", "1796671061459-check"))).toBe(
      "1796671061459-check",
    );
    expect(noteCopyIdOf("notes-page-2.png")).toBeNull();
    expect(noteCopyIdOf("photo · copy 1796671061459-check.png")).toBeNull();
  });

  it("shows minutes past a minute", () => {
    expect(liveSnapshotCaption(liveSnapshotFileName({ ...snapshot, ageMs: 125_000 }))).toBe(
      "iPad page 4 · 2m ago",
    );
  });
});

describe("sendsLiveSnapshot", () => {
  it.each([
    [
      "a touch device sends the page it opens on",
      { touch: true, wroteHere: false, change: "open" },
      true,
    ],
    [
      "a touch device sends a page turn before any ink",
      { touch: true, wroteHere: false, change: "turn" },
      true,
    ],
    [
      "a viewing desktop never sends a page turn",
      { touch: false, wroteHere: false, change: "turn" },
      false,
    ],
    [
      "a viewing desktop never sends on open",
      { touch: false, wroteHere: false, change: "open" },
      false,
    ],
    [
      "a desktop that wrote sends its page turns",
      { touch: false, wroteHere: true, change: "turn" },
      true,
    ],
    ["any device sends its own ink", { touch: false, wroteHere: true, change: "ink" }, true],
  ] as const)("%s", (_name, input, expected) => {
    expect(sendsLiveSnapshot(input)).toBe(expected);
  });
});
