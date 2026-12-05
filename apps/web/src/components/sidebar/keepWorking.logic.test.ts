import { describe, expect, it } from "vite-plus/test";

import {
  classifyStopText,
  decideNudge,
  KEEP_WORKING_NUDGE_CAP,
  type KeepWorkingThreadState,
  keepWorkingNudgeTotal,
  keepWorkingSkipReason,
  lastAssistantText,
  recordKeepWorkingRun,
  resolveKeepWorkingEnd,
  selectKeepWorkingThreads,
  startKeepWorkingSession,
} from "./keepWorking.logic";

const idle: KeepWorkingThreadState = {
  status: "completed",
  latestRunId: "run-2",
  needsUser: false,
  hasBackgroundWork: false,
  stopRequested: false,
  nudges: 0,
  judgedRunId: "run-1",
};

describe("keepWorkingSkipReason", () => {
  it.each([
    ["an idle thread whose run completed", {}, null],
    ["a shell that reports idle", { status: "idle" }, null],
    ["a pending approval or question", { needsUser: true }, "waiting"],
    ["a request pending while the run is live", { needsUser: true, status: "waiting" }, "waiting"],
    ["a thread that never ran", { status: null, latestRunId: null }, "unstarted"],
    ["a running run", { status: "running" }, "busy"],
    ["a queued run", { status: "queued" }, "busy"],
    ["background work still pending", { hasBackgroundWork: true }, "busy"],
    ["a failed run", { status: "failed" }, "failed"],
    ["a run the user interrupted", { status: "interrupted" }, "stopped"],
    ["a completed run the user asked to stop", { stopRequested: true }, "stopped"],
    ["a thread at the nudge cap", { nudges: KEEP_WORKING_NUDGE_CAP }, "capped"],
    ["a run already decided about", { judgedRunId: "run-2" }, "judged"],
  ] as const)("%s", (_name, overrides, expected) => {
    expect(keepWorkingSkipReason({ ...idle, ...overrides })).toBe(expected);
  });
});

describe("classifyStopText", () => {
  it.each([
    ["Fixed the parser. Next steps: wire the CLI and add tests.", "continue"],
    ["Done with the schema. I'll continue with the migration next.", "continue"],
    ["Two of five files are converted; the remaining three need the same change.", "continue"],
    ["Progress:\n- [x] parser\n- [ ] CLI\n- [ ] docs", "continue"],
    ["1. [x] parser\n2. [ ] CLI", "continue"],
    ["The endpoint is not yet implemented, only the types.", "continue"],
    ["All tests pass and the feature is complete.", "done"],
    ["Everything is merged. No remaining work.", "done"],
    ["All five files are converted, nothing left to do.", "done"],
    ["Checklist:\n- [x] parser\n- [x] CLI", "done"],
    ["Renamed it. The example is:\n```md\n- [ ] remaining todo\n```", "done"],
    ["", "done"],
    ["I converted two files. Should I convert the remaining three?", "waiting"],
    ["Next steps are ready, but I need your approval to run the migration.", "waiting"],
    ["Two options remain. Which approach would you like?\n", "waiting"],
    ["Remaining work is the deploy. Do you want me to push to production first.", "waiting"],
    ["Still need to delete the old table; please confirm before I do.", "waiting"],
    ["- [ ] deploy\n\nWaiting for your confirmation on the deploy.", "waiting"],
  ] as const)("%s", (text, expected) => {
    expect(classifyStopText(text)).toBe(expected);
  });
});

describe("decideNudge", () => {
  const workLeft = "Parser done. Next steps: the CLI.";

  it("nudges an idle thread that stopped with work left", async () => {
    expect(await decideNudge({ thread: idle, lastAssistantText: workLeft })).toEqual({
      nudge: true,
      reason: "continue",
    });
  });

  it("leaves a finished thread, a question, and a run with no reply alone", async () => {
    // A summary is asked once what is left; a bare DONE, or a second finished run, is left alone.
    expect(await decideNudge({ thread: idle, lastAssistantText: "All done." })).toEqual({
      nudge: true,
      reason: "probe",
    });
    expect(await decideNudge({ thread: idle, lastAssistantText: "DONE" })).toEqual({
      nudge: false,
      reason: "done",
    });
    expect(
      await decideNudge({ thread: { ...idle, probed: true }, lastAssistantText: "All done." }),
    ).toEqual({ nudge: false, reason: "done" });
    expect(await decideNudge({ thread: idle, lastAssistantText: "Shall I go on?" })).toEqual({
      nudge: false,
      reason: "waiting",
    });
    expect(await decideNudge({ thread: idle, lastAssistantText: null })).toEqual({
      nudge: false,
      reason: "done",
    });
  });

  it("never lets a classifier nudge a thread the state checks hold back", async () => {
    let asked = 0;
    const classify = async () => {
      asked += 1;
      return "continue" as const;
    };
    for (const thread of [
      { ...idle, needsUser: true },
      { ...idle, status: "failed" as const },
      { ...idle, status: "running" as const },
      { ...idle, nudges: KEEP_WORKING_NUDGE_CAP },
    ]) {
      expect((await decideNudge({ thread, lastAssistantText: workLeft, classify })).nudge).toBe(
        false,
      );
    }
    expect(asked).toBe(0);
  });

  it("takes the classifier's verdict over the heuristic and falls back when it throws", async () => {
    expect(
      await decideNudge({
        thread: idle,
        lastAssistantText: workLeft,
        classify: async () => "done",
      }),
    ).toEqual({ nudge: false, reason: "done" });
    expect(
      await decideNudge({
        thread: idle,
        lastAssistantText: "All done.",
        classify: async () => "continue",
      }),
    ).toEqual({ nudge: true, reason: "continue" });
    expect(
      await decideNudge({
        thread: idle,
        lastAssistantText: workLeft,
        classify: () => Promise.reject(new Error("model offline")),
      }),
    ).toEqual({ nudge: true, reason: "continue" });
  });
});

describe("lastAssistantText", () => {
  it("reads the run's final settled assistant message", () => {
    const message = (role: string, text: string, runId: string | null, streaming = false) => ({
      role,
      text,
      runId,
      streaming,
    });
    const messages = [
      message("assistant", "older run", "run-1"),
      message("user", "go on", "run-2"),
      message("assistant", "first", "run-2"),
      message("assistant", "last", "run-2"),
      message("assistant", "  ", "run-2"),
      message("assistant", "still typing", "run-2", true),
      message("user", "note", null),
    ];
    expect(lastAssistantText(messages, "run-2")).toBe("last");
    expect(lastAssistantText(messages, "run-3")).toBeNull();
  });
});

describe("session", () => {
  const hour = 3_600_000;

  it("selects the threads active within the window, most recent first", () => {
    const now = 100 * hour;
    expect(
      selectKeepWorkingThreads(
        [
          { key: "old", lastActiveAt: now - 4 * hour },
          { key: "edge", lastActiveAt: now - 3 * hour },
          { key: "new", lastActiveAt: now - hour },
          { key: "never", lastActiveAt: null },
        ],
        3,
        now,
      ),
    ).toEqual(["new", "edge"]);
  });

  it("resolves the end time from a duration or the next time the clock shows it", () => {
    const now = new Date(2026, 11, 1, 20, 30);
    expect(resolveKeepWorkingEnd({ kind: "hours", hours: 3 }, now)).toBe(now.getTime() + 3 * hour);
    expect(resolveKeepWorkingEnd({ kind: "clock", time: "21:00" }, now)).toBe(
      new Date(2026, 11, 1, 21, 0).getTime(),
    );
    expect(resolveKeepWorkingEnd({ kind: "clock", time: "20:30" }, now)).toBe(
      new Date(2026, 11, 2, 20, 30).getTime(),
    );
    expect(resolveKeepWorkingEnd({ kind: "clock", time: "9pm" }, now)).toBeNull();
  });

  it("counts nudges per thread and remembers the run it decided about", () => {
    let session = startKeepWorkingSession(["a", "b"], 3, 10);
    session = recordKeepWorkingRun(session, "a", "run-1", { nudge: true, reason: "continue" });
    session = recordKeepWorkingRun(session, "a", "run-2", { nudge: true, reason: "probe" });
    session = recordKeepWorkingRun(session, "b", "run-9", { nudge: false, reason: "done" });
    session = recordKeepWorkingRun(session, "missing", "run-1", {
      nudge: true,
      reason: "continue",
    });
    expect(session.threads).toEqual({
      a: { nudges: 2, judgedRunId: "run-2", probed: true, note: "asked what is left" },
      b: { nudges: 0, judgedRunId: "run-9", probed: false, note: "finished" },
    });
    expect(keepWorkingNudgeTotal(session)).toBe(2);
    expect(session.nextTask).toBe(false);
    expect(startKeepWorkingSession(["a"], 3, 10, true).nextTask).toBe(true);
  });
});
