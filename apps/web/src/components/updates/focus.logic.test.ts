import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  currentReply,
  earlierReplies,
  focusDeck,
  isYesNoQuestion,
  keyAction,
  planContinue,
  swipeAction,
  threadMoved,
} from "./focus.logic";

const swipe = (dx: number, dy: number, over: Partial<Parameters<typeof swipeAction>[0]> = {}) =>
  swipeAction({ dx, dy, sideways: true, upward: true, ...over });

describe("swipeAction", () => {
  it("maps left to seen, right to continue and up to reply", () => {
    expect(swipe(-120, 10)).toBe("seen");
    expect(swipe(120, -10)).toBe("continue");
    expect(swipe(5, -120)).toBe("reply");
  });

  it("ignores short, diagonal and downward drags", () => {
    expect(swipe(-40, 0)).toBeNull();
    expect(swipe(100, -90)).toBeNull();
    expect(swipe(0, 140)).toBeNull();
  });

  it("leaves a drag alone when the content under it scrolls that way", () => {
    expect(swipe(-120, 0, { sideways: false })).toBeNull();
    expect(swipe(0, -120, { upward: false })).toBeNull();
  });
});

describe("keyAction", () => {
  const press = (key: string, over: Partial<Parameters<typeof keyAction>[0]> = {}) =>
    keyAction({ key, modified: false, repeat: false, target: "page", ...over });

  it("maps arrows and Space", () => {
    expect(press("ArrowUp")).toBe("reply");
    expect(press("ArrowLeft")).toBe("seen");
    expect(press("ArrowRight")).toBe("continue");
    expect(press(" ")).toBe("reply");
    expect(press("ArrowDown")).toBeNull();
  });

  it("stays out of typing, shortcuts, held keys and a focused button's Space", () => {
    expect(press("ArrowLeft", { target: "field" })).toBeNull();
    expect(press("ArrowRight", { modified: true })).toBeNull();
    expect(press("ArrowRight", { repeat: true })).toBeNull();
    expect(press(" ", { target: "button" })).toBeNull();
    expect(press("ArrowLeft", { target: "button" })).toBe("seen");
  });
});

describe("isYesNoQuestion", () => {
  it.each([
    "I fixed the bug. Should I push it?",
    "Tests pass.\n\n**Want me to open a PR?**",
    "Done.\n\nIf that looks right, should I merge it?",
    "Shall I delete the old branch? Let me know.",
    "Do you want me to run it on the iPad too?",
    "Ready to deploy?",
    "I can push now, okay?",
    "Should I push it or not?",
  ])("yes: %s", (text) => {
    expect(isYesNoQuestion(text)).toBe(true);
  });

  it.each([
    "All done.",
    "Which branch should I use?",
    "What should I do next, and should I wait?",
    "Should I use Postgres or SQLite?",
    "Should I push it?\n\nI pushed it already.",
    "Is it fixed? Yes. Every test passes now.",
    "Here is the query:\n\n```sql\nselect * from t where a = ?\n```",
    "Anything else?",
    "",
  ])("not yes/no: %s", (text) => {
    expect(isYesNoQuestion(text)).toBe(false);
  });
});

const none: PendingThreadRequests = { approvals: [], userInputs: [] };
const quiet = { hasPendingApprovals: false, hasPendingUserInput: false };

const approval = (over: object = {}) =>
  ({
    approvals: [{ requestId: "a1", responseCapability: "live", detail: "rm build", ...over }],
    userInputs: [],
  }) as unknown as PendingThreadRequests;

const question = (...questions: object[]) =>
  ({
    approvals: [],
    userInputs: [
      {
        requestId: "q1",
        responseCapability: "live",
        questions: questions.map((item) => ({ id: "one", options: [], ...item })),
      },
    ],
  }) as unknown as PendingThreadRequests;

describe("planContinue", () => {
  const plan = (over: Partial<Parameters<typeof planContinue>[0]>) =>
    planContinue({ status: "Done", thread: quiet, pending: none, message: "All done.", ...over });
  const asking = {
    status: "Needs you" as const,
    thread: { ...quiet, hasPendingUserInput: true },
  };

  it("sends continue after a plain reply and yes after a yes/no question", () => {
    expect(plan({})).toEqual({ kind: "turn", text: "continue" });
    expect(plan({ message: "Should I push it?" })).toEqual({ kind: "turn", text: "yes" });
  });

  it("retries a failed or stopped run with continue, whatever the last message asked", () => {
    for (const status of ["Failed", "Logged"] as const) {
      expect(plan({ status, message: "Should I push it?" })).toEqual({
        kind: "turn",
        text: "continue",
      });
    }
  });

  it("approves the pending approval once, passing on its warning", () => {
    const thread = { ...quiet, hasPendingApprovals: true };
    expect(plan({ status: "Needs you", thread, pending: approval() })).toEqual({
      kind: "approve",
      requestId: "a1",
    });
    expect(
      plan({
        thread,
        pending: approval({
          options: [{ decision: "accept", label: "Allow", warning: "Deletes files." }],
        }),
      }),
    ).toEqual({ kind: "approve", requestId: "a1", warning: "Deletes files." });
  });

  it("refuses an approval it cannot give as a one-off", () => {
    const thread = { ...quiet, hasPendingApprovals: true };
    for (const pending of [
      approval({ responseCapability: "not_resumable" }),
      // Nothing on screen would say what is being approved.
      approval({ detail: undefined }),
      approval({ options: [{ decision: "acceptAlways", label: "Always" }] }),
      none,
    ]) {
      expect(plan({ thread, pending }).kind).toBe("blocked");
    }
  });

  it("answers a yes/no question with its yes option, or plain yes when free-form", () => {
    expect(
      plan({
        ...asking,
        pending: question({
          question: "Push now?",
          options: [{ label: "Yes, push", value: "push" }, { label: "No" }],
        }),
      }),
    ).toEqual({ kind: "answer", requestId: "q1", answers: { one: "push" }, text: "Yes, push" });
    expect(plan({ ...asking, pending: question({ question: "Should I push now?" }) })).toEqual({
      kind: "answer",
      requestId: "q1",
      answers: { one: "yes" },
      text: "yes",
    });
  });

  it("never guesses at other questions", () => {
    for (const pending of [
      question({ question: "Which database?", options: [{ label: "SQLite" }] }),
      question({ question: "What name?" }),
      question({ question: "Should I push?" }, { id: "two", question: "Should I tag?" }),
      question({ question: "Should I push?", multiSelect: true }),
      question({ question: "Should I push?", allowCustomAnswer: false }),
      question({ question: "Push?", options: [{ label: "Yes, once" }, { label: "Yes, always" }] }),
      none,
    ]) {
      expect(plan({ ...asking, pending }).kind).toBe("blocked");
    }
  });

  it("waits for the thread to load and leaves running work alone", () => {
    expect(plan({ pending: undefined }).kind).toBe("blocked");
    expect(plan({ status: "Running" }).kind).toBe("blocked");
  });
});

describe("currentReply", () => {
  const reply = { type: "assistant_message", runId: "r2", text: "Should I push?" };
  const asked = { type: "user_message", runId: "r2", text: "no" };

  it("is the latest run's message, and only while nobody has answered it", () => {
    const read = (...items: object[]) =>
      currentReply(items.map((item) => ({ item })) as never, "r2");
    expect(read(reply)).toBe("Should I push?");
    expect(read(reply, { type: "reasoning", runId: "r2", text: "hm" })).toBe("Should I push?");
    expect(read(reply, asked)).toBeUndefined();
    expect(read({ ...reply, runId: "r1" })).toBeUndefined();
    expect(read()).toBeUndefined();
  });
});

describe("threadMoved", () => {
  const before = {
    latestRun: { runId: "r1" },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
  };

  it("holds a send once the thread has a new run or ask, or is gone", () => {
    expect(threadMoved(before, { ...before })).toBe(false);
    expect(threadMoved(before, null)).toBe(true);
    expect(threadMoved(before, { ...before, latestRun: { runId: "r2" } })).toBe(true);
    expect(threadMoved(before, { ...before, hasPendingApprovals: true })).toBe(true);
    expect(threadMoved(before, { ...before, archivedAt: "2026-12-03" })).toBe(true);
  });
});

describe("focusDeck", () => {
  it("steps through everything but running work", () => {
    expect(focusDeck([{ status: "Needs you" }, { status: "Running" }, { status: "Done" }])).toEqual(
      [{ status: "Needs you" }, { status: "Done" }],
    );
  });
});

describe("earlierReplies", () => {
  const reply = (id: string, runId: string, at: number) => ({
    id,
    runId,
    updatedAt: DateTime.makeUnsafe(at),
  });
  const replies = [
    reply("old", "run-1", 10),
    reply("narration", "run-2", 20),
    reply("second", "run-2", 21),
    reply("third", "run-4", 40),
    reply("latest", "run-5", 50),
  ];
  const ids = (latestId: string | undefined, since: number) =>
    earlierReplies(replies, latestId, since).map((item) => item.id);

  it("keeps each unread run's last reply, oldest first, without the one on the card", () => {
    expect(ids("latest", 15)).toEqual(["second", "third"]);
    expect(ids("latest", 0)).toEqual(["old", "second", "third"]);
  });

  it("has nothing earlier once the chat was read, or before a reply is shown", () => {
    expect(ids("latest", 45)).toEqual([]);
    expect(ids(undefined, 0)).toEqual([]);
  });
});
