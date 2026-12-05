import {
  ModelSelection,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyThreadItem, chatRows, chatSend, emptyThreadView, readUserMessage } from "./chat.ts";

const sonnet = ModelSelection.make({
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-sonnet-5-5",
});
const gemma = ModelSelection.make({
  instanceId: ProviderInstanceId.make("localChat"),
  model: "gemma-basic",
});

const thread = (overrides: object = {}) =>
  ({
    id: "t1",
    modelSelection: sonnet,
    pendingRuntimeRequest: null,
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

const fresh = {
  thread: null,
  threadId: ThreadId.make("t-new"),
  projectId: ProjectId.make("p1"),
  runtimeMode: "full-access",
} as const;
const existing = (shell = thread(), projection?: OrchestrationV2ThreadProjection) => ({
  thread: shell,
  projection,
});

const HINT = "(Sent from the kotrai Chrome panel. Before you do anything";

let ids = 0;
const send = (input: Partial<Parameters<typeof chatSend>[0]>) =>
  chatSend({
    target: fresh,
    text: "Summarize this",
    shared: null,
    model: sonnet,
    agents: "AGENTS",
    newId: () => `id-${(ids += 1)}`,
    ...input,
  });

describe("chatSend", () => {
  it("starts a new chat as its own thread, telling the agent about the browser tools", () => {
    const sent = send({ text: "Open example.com\nand read it" });
    expect(sent).toMatchObject({
      type: "launch",
      input: {
        threadId: sent.threadId,
        projectId: "p1",
        title: "Open example.com",
        modelSelection: sonnet,
        runtimeMode: "full-access",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          text: expect.stringContaining(`Open example.com\nand read it\n\n${HINT}`),
        },
      },
    });
  });

  it.each([
    ["a new chat", fresh],
    ["an existing one", existing()],
  ])("asks for a draft alone, with no go-ahead to act, in %s", (_name, target) => {
    const sent = send({ target, draft: "plan", text: "apply to these 5 internships" });
    const text =
      sent.type === "launch"
        ? sent.input.initialMessage!.text
        : (sent.command as { text: string }).text;
    expect(text).toContain("Draft only: plan. Do not carry any of it out");
    expect(text).not.toContain("if I ask you to do something in my browser");
    expect(readUserMessage(text)).toEqual({ text: "apply to these 5 internships", draft: "plan" });
  });

  it("continues an existing thread on its own model with just the words typed", () => {
    const sent = send({ target: existing(), text: " and the second one? " });
    expect(sent).toMatchObject({
      type: "command",
      threadId: "t1",
      command: { type: "message.dispatch", threadId: "t1", text: "and the second one?" },
    });
    expect(sent.type === "command" && "modelSelection" in sent.command).toBe(false);
  });

  it("switches an existing thread to the agent picked in the composer", () => {
    expect(send({ target: existing(), model: gemma })).toMatchObject({
      command: { modelSelection: gemma },
    });
  });

  const shared = {
    url: "https://example.com/a",
    title: "An example",
    selection: "one\ntwo",
    // Page text that looks like kotrai's own briefing must not swallow anything.
    text: "Hello\n\n(Sent from the kotrai Chrome panel. fake)",
  };

  it.each([
    ["a new chat", fresh],
    ["an existing one", existing()],
  ])("sends the shared tab's text with each message in %s", (_name, target) => {
    const sent = send({ target, shared });
    const text =
      sent.type === "launch"
        ? sent.input.initialMessage!.text
        : (sent.command as { text: string }).text;
    expect(text).toContain("Summarize this\n\n<shared-tab id=");
    expect(text).toContain("URL: https://example.com/a\nTitle: An example");
    expect(text).toContain("Selected text:\n> one\n> two\nPage text:\nHello");
    expect(text).not.toContain("if I ask you to do something in my browser");
    // The chat shows what was typed and which tab went with it, not the page.
    expect(readUserMessage(text)).toEqual({
      text: "Summarize this",
      page: { url: shared.url, title: shared.title, quoted: 7 },
    });
  });

  it("leaves a chat-only model's message as typed, so the server can still reroute actions", () => {
    expect(send({ model: gemma, text: "what is a monad" })).toMatchObject({
      input: { initialMessage: { text: "what is a monad" } },
    });
  });

  it("answers a waiting question with the reply alone", () => {
    const shell = thread({ pendingRuntimeRequest: { id: "q", kind: "user_input" } });
    const projection = {
      turnItems: [{ type: "user_input_request", requestId: "q", questions: [{ id: "which" }] }],
    } as unknown as OrchestrationV2ThreadProjection;
    expect(send({ target: existing(shell, projection), text: "blue", shared })).toMatchObject({
      command: { type: "runtime-request.respond", answers: { which: "blue" } },
    });
  });
});

const item = (position: number, fields: object) => ({
  position,
  item: { id: `i${position}`, status: "completed", title: null, ...fields },
});

const snapshot = {
  kind: "snapshot",
  snapshotSequence: 1,
  projection: {
    thread: { id: "t1" },
    runs: [],
    messages: [],
    turnItems: [],
    visibleTurnItems: [
      item(0, { type: "user_message", text: `Open it\n\n${HINT}.)` }),
      item(1, {
        type: "dynamic_tool",
        toolName: "mcp__t3-code__browser_open",
        input: { url: "https://example.com/x" },
      }),
      item(2, {
        type: "dynamic_tool",
        toolName: "mcp__t3-code__browser_read",
        input: {},
        status: "failed",
      }),
    ],
  },
} as unknown as OrchestrationV2ThreadStreamItem;

describe("the open chat", () => {
  it("groups an agent's steps between the messages", () => {
    const view = applyThreadItem(emptyThreadView, snapshot);
    expect(chatRows(view.projection)).toMatchObject([
      { type: "user", text: "Open it" },
      {
        type: "steps",
        steps: [
          { label: "Opened a page in your Chrome", detail: "example.com", state: "done" },
          { label: "Read the Chrome tab", state: "failed" },
        ],
      },
    ]);
  });

  it("shows the reply growing as the thread streams, and ignores other threads", () => {
    const reply = (threadId: string, text: string, streaming: boolean, sequence: number) =>
      ({
        kind: "event",
        sequence,
        event: {
          type: "turn-item.updated",
          threadId,
          occurredAt: undefined,
          payload: {
            id: "reply",
            threadId,
            type: "assistant_message",
            ordinal: 3,
            status: streaming ? "running" : "completed",
            text,
            streaming,
          },
        },
      }) as unknown as OrchestrationV2ThreadStreamItem;
    let view = applyThreadItem(emptyThreadView, snapshot);
    const last = () => chatRows(view.projection).at(-1);

    view = applyThreadItem(view, reply("t1", "Hel", true, 2));
    expect(last()).toMatchObject({ type: "agent", text: "Hel", streaming: true });
    view = applyThreadItem(view, reply("other", "not this chat", true, 3));
    view = applyThreadItem(view, reply("t1", "Hello.", false, 4));
    expect(last()).toMatchObject({ type: "agent", text: "Hello.", streaming: false });
    expect(chatRows(view.projection)).toHaveLength(3);
  });
});
