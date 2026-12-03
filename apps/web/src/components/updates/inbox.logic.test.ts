import { expect, it } from "vite-plus/test";
import { planInboxSend, resolveInboxReply, routeInboxReply } from "./inbox.logic";

const targets = [
  { key: "a", title: "Fix the parser" },
  { key: "b", title: "Fix login (iPad)" },
  { key: "c", title: "Docs" },
];

it.each([
  // reply-to picks the thread
  ["ship it", "c", { key: "c", text: "ship it" }],
  // @thread wins over reply-to, by full handle or unique prefix
  ["@fix-the-parser go on", "c", { key: "a", text: "go on" }],
  ["@Fix-Login, retry\nplease", null, { key: "b", text: "retry\nplease" }],
  ["@docs ok", null, { key: "c", text: "ok" }],
])("routes %j", (input, replyKey, expected) => {
  expect(routeInboxReply(input, replyKey, targets)).toEqual(expected);
});

it.each([
  ["go on", null],
  ["go on", "gone"],
  ["@fix go on", "c"],
  ["@dcos go on", "c"],
  ["@! go on", "c"],
  ["@docs", null],
])("sends %j nowhere rather than guess", (input, replyKey) => {
  expect(routeInboxReply(input, replyKey, targets)).toHaveProperty("error");
});

const idle = { hasPendingApprovals: false, hasPendingUserInput: false };
const question = (extra = {}) => ({
  requestId: "q1",
  responseCapability: "live",
  questions: [{ id: "db", multiSelect: false, options: [{ label: "Postgres", value: "pg" }] }],
  ...extra,
});
const plan = (text: string, thread: object, pending: object) =>
  planInboxSend(text, { ...idle, ...thread }, {
    approvals: [],
    userInputs: [],
    ...pending,
  } as never);

it("starts a turn when the thread asks nothing", () => {
  expect(plan("go", {}, {})).toEqual({ kind: "turn" });
});

it("answers the pending question, matching an option by its label", () => {
  expect(plan("postgres", {}, { userInputs: [question()] })).toEqual({
    kind: "answer",
    requestId: "q1",
    answers: { db: "pg" },
  });
  expect(plan("sqlite", {}, { userInputs: [question()] })).toMatchObject({
    answers: { db: "sqlite" },
  });
});

it.each([
  ["an approval", {}, { approvals: [{}] }],
  ["a request not loaded yet", { hasPendingUserInput: true }, {}],
  ["a dead request", {}, { userInputs: [question({ responseCapability: "not_resumable" })] }],
  [
    "a fixed choice",
    {},
    {
      userInputs: [
        question({
          questions: [{ id: "db", multiSelect: false, allowCustomAnswer: false, options: [] }],
        }),
      ],
    },
  ],
])("does not type into %s", (_, thread, pending) => {
  expect(plan("sqlite", thread, pending)).toHaveProperty("kind", "blocked");
});

const listed = (key: string, title: string, ask: string | undefined = "", shown = true) => ({
  key,
  title,
  ask,
  shown,
});
const deploy = listed("d", "Deploy");
const staging = listed("s", "Deploy staging");

it("sends when the target still asks what it asked while the reply was written", () => {
  expect(resolveInboxReply("@deploy yes", null, [deploy], [deploy, staging])).toEqual({
    key: "d",
    text: "yes",
  });
});

it.each([
  ["the named thread left", "@deploy yes", [deploy, staging], [staging]],
  ["the named thread is not shown", "@deploy yes", [], [{ ...deploy, shown: false }, staging]],
  ["the thread asks something new", "@deploy yes", [deploy], [listed("d", "Deploy", "q2")]],
  ["the thread arrived mid-reply", "@deploy yes", [], [deploy]],
  ["the thread is still loading", "@deploy yes", [deploy], [{ ...deploy, ask: undefined }]],
])("holds the reply when %s", (_, input, before, now) => {
  expect(resolveInboxReply(input, null, before, now)).toHaveProperty("error");
});
