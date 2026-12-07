import { describe, expect, it } from "vite-plus/test";

import {
  chooseLiveSnapshot,
  isSheetWriterDevice,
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

describe("isSheetWriterDevice", () => {
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
  it.each([
    ["an iPad, which reports a Mac user agent with touch", MAC, 5, true],
    ["an older iPad user agent", "Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X)", 5, true],
    ["the Mac", MAC, 0, false],
    ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)", 5, false],
    ["an Android phone", "Mozilla/5.0 (Linux; Android 10; K) Mobile Safari/537.36", 5, false],
  ] as const)("%s", (_name, userAgent, touchPoints, expected) => {
    expect(isSheetWriterDevice(userAgent, touchPoints)).toBe(expected);
  });
});
