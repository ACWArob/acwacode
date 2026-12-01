// @effect-diagnostics nodeBuiltinImport:off -- Drives the agent as a real stdio subprocess against a fake model server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";
// @ts-expect-error -- A zero-dependency .mjs that users copy as is, so it ships no declarations.
import * as LocalChatUntyped from "./local-chat-acp.mjs";

interface HistoryEntry {
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly images?: ReadonlyArray<string>;
}
interface PlanStep {
  readonly id: string;
  readonly instruction: string;
  readonly needs: ReadonlyArray<string>;
}
type StepsPlan = {
  readonly direct: false;
  readonly steps: ReadonlyArray<PlanStep>;
  readonly final: string;
};
type OpenAiMessage = {
  readonly role: string;
  readonly content:
    | string
    | ReadonlyArray<
        | { readonly type: "text"; readonly text: string }
        | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
      >;
};
interface LocalChatModule {
  readonly ASSISTED: string;
  readonly promptToUserTurn: (
    blocks: ReadonlyArray<unknown>,
    readText: (path: string) => string | undefined,
  ) => { text: string; images: Array<string>; attachments: Array<string> };
  readonly buildChatMessages: (
    system: string,
    history: ReadonlyArray<HistoryEntry>,
    options?: { readonly budget?: number; readonly maxImages?: number },
  ) => Array<OpenAiMessage>;
  readonly parseSseLines: (buffer: string) => { events: Array<unknown>; rest: string };
  readonly parsePlan: (raw: string) => { readonly direct: true } | StepsPlan;
  readonly orderSteps: (steps: ReadonlyArray<PlanStep>) => Array<PlanStep>;
  readonly buildPlanPrompt: (input: {
    readonly request: string;
    readonly history: ReadonlyArray<HistoryEntry>;
    readonly attachments: ReadonlyArray<string>;
  }) => string;
  readonly buildStepMessages: (input: {
    readonly step: PlanStep;
    readonly outputs: ReadonlyMap<string, string>;
    readonly request: string;
    readonly images: ReadonlyArray<string>;
  }) => Array<OpenAiMessage>;
  readonly buildCheckPrompt: (input: {
    readonly request: string;
    readonly plan: StepsPlan;
    readonly outputs: ReadonlyMap<string, string>;
  }) => string;
  readonly cleanCliOutput: (text: string) => string;
}

const {
  ASSISTED,
  buildChatMessages,
  buildCheckPrompt,
  buildPlanPrompt,
  buildStepMessages,
  cleanCliOutput,
  orderSteps,
  parsePlan,
  parseSseLines,
  promptToUserTurn,
} = LocalChatUntyped as LocalChatModule;

const AGENT = NodeURL.fileURLToPath(new URL("./local-chat-acp.mjs", import.meta.url));

describe("promptToUserTurn", () => {
  it("drops host instructions, inlines text attachments and resources, and keeps images", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-chat-test-"));
    const notes = NodePath.join(dir, "notes.txt");
    NodeFS.writeFileSync(notes, "x".repeat(13000));
    try {
      const turn = promptToUserTurn(
        [
          {
            type: "text",
            text: `<t3_code_instructions>\nlong tool rules\n</t3_code_instructions>\n\n<user_request>\nSummarize this\n\n[Attached file "notes.txt" is saved at: ${notes}]\n\n[Attached image "shot.png" is saved at: /x/shot.png]\n</user_request>`,
          },
          { type: "image", data: "AAAA", mimeType: "image/png" },
          { type: "resource", resource: { uri: "file:///a/b/readme.md", text: "# Hi" } },
          { type: "text", text: "<runtime_info>harness info</runtime_info>" },
        ],
        (path) => (NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : undefined),
      );
      expect(turn.text.startsWith("Summarize this")).toBe(true);
      expect(turn.text).not.toMatch(/tool rules|harness info|user_request|shot\.png/);
      expect(turn.text).toContain("--- notes.txt ---");
      expect(turn.text).toContain("[truncated: 1000 more characters not shown]");
      expect(turn.text).toContain("--- readme.md ---\n# Hi");
      expect(turn.images).toEqual(["data:image/png;base64,AAAA"]);
      expect(turn.attachments).toEqual(["image", "readme.md (4 chars)", "notes.txt (13000 chars)"]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("buildChatMessages", () => {
  it("keeps the newest turns that fit, starts on a user turn, and keeps only the newest images", () => {
    const big = "y".repeat(4000); // ~1000 tokens
    const history = [
      { role: "user" as const, content: big, images: ["img1"] },
      { role: "assistant" as const, content: big },
      { role: "user" as const, content: "second", images: ["img2", "img3"] },
      { role: "assistant" as const, content: big },
      { role: "user" as const, content: "latest", images: ["img4"] },
    ];
    const messages = buildChatMessages("sys", history, { budget: 4000, maxImages: 2 });
    expect(messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    const urls = messages.flatMap((message) =>
      Array.isArray(message.content)
        ? message.content.flatMap((part) => (part.type === "image_url" ? [part.image_url.url] : []))
        : [],
    );
    expect(urls).toEqual(["img3", "img4"]);
    expect(JSON.stringify(messages[1])).toContain("[earlier image omitted]");
  });

  it("always sends the latest turn even when it alone is over budget", () => {
    const messages = buildChatMessages("sys", [{ role: "user", content: "z".repeat(100000) }], {
      budget: 10,
    });
    expect(messages).toHaveLength(2);
  });
});

describe("parseSseLines", () => {
  it("returns deltas, ignores comments and keeps the unfinished tail", () => {
    const { events, rest } = parseSseLines(
      ': keep-alive\ndata: {"choices":[{"delta":{"content":"Hi"}}]}\r\ndata: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}\ndata: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\ndata: [DONE]\ndata: {"cho',
    );
    expect(events).toEqual([
      { text: "Hi", thought: "" },
      { text: "", thought: "hmm" },
      { usage: { prompt_tokens: 12, completion_tokens: 3 } },
      { text: "", thought: "" },
      { done: true },
    ]);
    expect(rest).toBe('data: {"cho');
  });
});

describe("parsePlan", () => {
  it.each([
    ["garbage", "I think we should just answer"],
    ["direct", '{"direct": true}'],
    ["bad json", '{"steps": [ {"id": }'],
    ["no usable steps", '{"steps":[{"id":"a"}]}'],
  ])("falls back to direct on %s", (_name, raw) => {
    expect(parsePlan(raw)).toEqual({ direct: true });
  });

  it("strips fences, caps at five steps, drops unknown needs and fixes ids", () => {
    const steps = Array.from({ length: 7 }, (_, index) => ({
      id: index === 1 ? "s0" : `s${index}`,
      instruction: `do ${index}`,
      needs: index === 2 ? ["missing", "s0", "s2"] : [],
    }));
    const plan = parsePlan(
      `Here:\n\`\`\`json\n${JSON.stringify({ steps, final: "join" })}\n\`\`\``,
    );
    if (plan.direct) throw new Error("expected steps");
    expect(plan.steps.map((step) => step.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    expect(plan.steps[2]).toEqual({ id: "s2", instruction: "do 2", needs: ["s0"] });
    expect(plan.final).toBe("join");
  });

  it("orders steps by needs and breaks cycles", () => {
    const steps: ReadonlyArray<PlanStep> = [
      { id: "b", instruction: "b", needs: ["a"] },
      { id: "a", instruction: "a", needs: [] },
    ];
    expect(orderSteps(steps).map((step) => step.id)).toEqual(["a", "b"]);
    const cyclic = orderSteps([
      { id: "x", instruction: "x", needs: ["y"] },
      { id: "y", instruction: "y", needs: ["x"] },
    ]);
    expect(cyclic).toEqual([
      { id: "x", instruction: "x", needs: [] },
      { id: "y", instruction: "y", needs: ["x"] },
    ]);
  });
});

describe("prompt assembly", () => {
  it("caps reasoner prompts and gives each step only the outputs it needs", () => {
    const planPrompt = buildPlanPrompt({
      request: "r".repeat(50000),
      history: [{ role: "user", content: "earlier question" }],
      attachments: ["image", "a.txt (10 chars)"],
    });
    expect(planPrompt.length).toBeLessThan(12200);
    expect(planPrompt).toContain("User: earlier question");
    expect(planPrompt).toContain("Attachments: image, a.txt (10 chars)");

    const outputs = new Map([
      ["a", "alpha"],
      ["b", "beta"],
    ]);
    const step = { id: "c", instruction: "Combine", needs: ["b"] };
    const [, user] = buildStepMessages({ step, outputs, request: "req", images: ["img"] });
    const userText = JSON.stringify(user);
    expect(userText).toContain("[b]\\nbeta");
    expect(userText).not.toContain("alpha");
    expect(userText).toContain("img");

    const check = buildCheckPrompt({
      request: "req",
      plan: { direct: false, steps: [{ id: "a", instruction: "A", needs: [] }], final: "join" },
      outputs,
    });
    expect(check).toContain("[a] A\nalpha");
    expect(check).toContain("How to combine the steps: join");
  });

  it("cleans CLI colours and the opencode header line", () => {
    expect(
      cleanCliOutput("\u001B[1m> build · some-model\u001B[0m\n\n\u001B[32mAnswer\u001B[0m\n"),
    ).toBe("Answer");
  });
});

interface FakeModel {
  readonly url: string;
  readonly requests: Array<{
    messages: Array<{ role: string; content: unknown }>;
    max_tokens: number;
  }>;
  readonly close: () => Promise<void>;
}

async function startFakeModel(): Promise<FakeModel> {
  const requests: FakeModel["requests"] = [];
  const server = NodeHttp.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: [{ id: "gemma-4-e4b-it" }, { id: "nomic-embed" }, { id: "qwen3-4b" }],
        }),
      );
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const request = JSON.parse(body);
      requests.push(request);
      const last = JSON.stringify(request.messages.at(-1).content);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunk = (text: string) =>
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
      const step = /Your step: ([^"\\]+)/.exec(last);
      if (last.includes("HOLD")) {
        chunk("partial");
        return;
      }
      res.write(": keep-alive\n\n");
      if (step) {
        chunk("out:");
        chunk(step[1]!);
      } else {
        chunk("Hello ");
        chunk("there");
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

interface Notification {
  readonly sessionUpdate: string;
  readonly text: string;
}

function startAgent(env: Record<string, string>) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-chat-home-"));
  // HOME without ~/.lmstudio, so the agent never runs a real `lms`.
  const child = NodeChildProcess.spawn(process.execPath, [AGENT], {
    env: { PATH: process.env.PATH ?? "", HOME: home, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.resume();
  const pending = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  const notifications: Array<Notification> = [];
  const listeners = new Set<(update: Notification) => void>();
  const stray: Array<string> = [];
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "session/update") {
      const update = {
        sessionUpdate: message.params.update.sessionUpdate,
        text: message.params.update.content?.text ?? "",
      };
      notifications.push(update);
      for (const listener of listeners) listener(update);
    } else if (pending.has(message.id)) {
      pending.get(message.id)!(message);
      pending.delete(message.id);
    } else {
      stray.push(line);
    }
  });
  let nextId = 1;
  const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
  return {
    notifications,
    stray,
    request: (method: string, params: Record<string, unknown>) =>
      new Promise<{ result?: any; error?: any }>((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
    notify: (method: string, params: Record<string, unknown>) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`),
    nextUpdate: (kind: string) =>
      new Promise<Notification>((resolve) => {
        const listener = (update: Notification) => {
          if (update.sessionUpdate !== kind) return;
          listeners.delete(listener);
          resolve(update);
        };
        listeners.add(listener);
      }),
    async [Symbol.asyncDispose]() {
      child.stdin.end();
      child.kill();
      await exited;
      NodeFS.rmSync(home, { recursive: true, force: true });
    },
  };
}

const messageText = (notifications: ReadonlyArray<Notification>) =>
  notifications
    .filter((update) => update.sessionUpdate === "agent_message_chunk")
    .map((update) => update.text)
    .join("");

function writeFakeReasoner(dir: string) {
  const path = NodePath.join(dir, "fake-reasoner.mjs");
  NodeFS.writeFileSync(
    path,
    `let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  if (input.includes("Reply with ONLY JSON")) {
    const plan = { steps: [
      { id: "b", instruction: "Uppercase the word", needs: ["a"] },
      { id: "a", instruction: "Write the word", needs: [] },
    ], final: "Return the uppercased word" };
    process.stdout.write("\\u001b[2m> build · fake\\u001b[0m\\n" + "\`\`\`json\\n" + JSON.stringify(plan) + "\\n\`\`\`\\n");
  } else {
    const ok = input.includes("out:Write the word") && input.includes("out:Uppercase the word");
    process.stdout.write("Checked answer: " + (ok ? "WORD" : "missing step outputs"));
  }
});
`,
  );
  return path;
}

describe("local chat agent over stdio", () => {
  it("lists both Gemma modes, streams basic replies with history, and cancels", async () => {
    const model = await startFakeModel();
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url, ASSIST_REASONER: "none" });
      const init = await agent.request("initialize", {
        protocolVersion: 2,
        clientCapabilities: {},
      });
      expect(init.result.agentCapabilities.promptCapabilities).toMatchObject({
        image: true,
        embeddedContext: true,
      });
      expect(init.result.agentInfo.name).toBe("Local chat");

      const created = await agent.request("session/new", {
        cwd: "/tmp",
        mcpServers: [{ name: "t3", command: "node", args: [], env: [] }],
      });
      const sessionId = created.result.sessionId;
      expect(created.result.models.currentModelId).toBe("gemma-basic");
      expect(
        created.result.models.availableModels.map((entry: { modelId: string; name: string }) => [
          entry.modelId,
          entry.name,
        ]),
      ).toEqual([
        ["gemma-basic", "Gemma basic (local)"],
        ["gemma-assisted", "Gemma assisted (local + planner)"],
        ["basic:qwen3-4b", "qwen3-4b (local)"],
      ]);

      const first = await agent.request("session/prompt", {
        sessionId,
        prompt: [
          { type: "text", text: "Hi" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ],
      });
      expect(first.result).toEqual({ stopReason: "end_turn" });
      expect(messageText(agent.notifications)).toBe("Hello there");
      expect(JSON.stringify(model.requests[0]!.messages[1])).toContain(
        "data:image/png;base64,AAAA",
      );
      expect(model.requests[0]!.max_tokens).toBe(1500);

      await agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "Again" }],
      });
      expect(model.requests[1]!.messages.map((message) => message.role)).toEqual([
        "system",
        "user",
        "assistant",
        "user",
      ]);

      const firstChunk = agent.nextUpdate("agent_message_chunk");
      const held = agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "HOLD" }],
      });
      await firstChunk;
      agent.notify("session/cancel", { sessionId });
      expect((await held).result).toEqual({ stopReason: "cancelled" });
      expect(agent.stray).toEqual([]);
    } finally {
      await model.close();
    }
  });

  it("runs plan, two steps and check in assisted mode, and falls back to basic without a planner", async () => {
    const model = await startFakeModel();
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-chat-reasoner-test-"));
    try {
      const reasoner = writeFakeReasoner(dir);
      {
        await using agent = startAgent({
          LOCAL_MODEL_URL: model.url,
          ASSIST_REASONER_CMD: JSON.stringify([process.execPath, reasoner]),
        });
        await agent.request("initialize", { protocolVersion: 1 });
        const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
        await agent.request("session/set_model", {
          sessionId: result.sessionId,
          modelId: ASSISTED,
        });
        const done = await agent.request("session/prompt", {
          sessionId: result.sessionId,
          prompt: [{ type: "text", text: "Write a word, then uppercase it" }],
        });
        expect(done.result).toEqual({ stopReason: "end_turn" });
        expect(messageText(agent.notifications)).toBe("Checked answer: WORD");
        const progress = agent.notifications
          .filter((update) => update.sessionUpdate === "agent_thought_chunk")
          .map((update) => update.text.trim());
        expect(progress).toEqual([
          "Planning…",
          "Step 1/2: Write the word",
          "Step 2/2: Uppercase the word",
          "Checking…",
        ]);
        expect(model.requests.map((request) => request.max_tokens)).toEqual([700, 700]);
        expect(JSON.stringify(model.requests[1]!.messages)).toContain("[a]\\nout:Write the word");
      }
      {
        await using agent = startAgent({
          LOCAL_MODEL_URL: model.url,
          ASSIST_REASONER_CMD: JSON.stringify([process.execPath, "-e", "process.exit(1)"]),
        });
        await agent.request("initialize", { protocolVersion: 1 });
        const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
        await agent.request("session/set_model", {
          sessionId: result.sessionId,
          modelId: ASSISTED,
        });
        await agent.request("session/prompt", {
          sessionId: result.sessionId,
          prompt: [{ type: "text", text: "Hi" }],
        });
        expect(messageText(agent.notifications)).toBe(
          "Hello there\n\n(Planner unavailable, answered by Gemma alone.)",
        );
      }
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
      await model.close();
    }
  });

  it("answers with a readable message when no local model server is running", async () => {
    const model = await startFakeModel();
    const url = model.url;
    await model.close();
    await using agent = startAgent({ LOCAL_MODEL_URL: url });
    await agent.request("initialize", { protocolVersion: 1 });
    const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
    expect(result.models.availableModels).toHaveLength(2);
    const done = await agent.request("session/prompt", {
      sessionId: result.sessionId,
      prompt: [{ type: "text", text: "Hi" }],
    });
    expect(done.result).toEqual({ stopReason: "end_turn" });
    expect(messageText(agent.notifications)).toContain(`No local model server at ${url}`);
  });
});
