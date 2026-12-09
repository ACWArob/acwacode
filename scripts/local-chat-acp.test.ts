// @effect-diagnostics nodeBuiltinImport:off -- Drives the agent as a real stdio subprocess against a fake model server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";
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
interface PickerModel {
  readonly modelId: string;
  readonly name: string;
}
interface AgentRun {
  readonly cwd: string;
  readonly task: string;
  readonly complete: (
    messages: ReadonlyArray<{ role: string; content: string }>,
  ) => Promise<string>;
  readonly approve: (id: string, tool: string, args: Record<string, unknown>) => Promise<boolean>;
  readonly onToolResult?: (id: string, ok: boolean, output: string) => void;
  readonly context?: () => Promise<number>;
  readonly browser?: (tool: string, args: object) => Promise<string>;
}
interface LocalChatModule {
  readonly AGENT: string;
  readonly runLocalAgent: (run: AgentRun) => Promise<string>;
  readonly compactPage: (result: string, cap: number) => string;
  readonly isShortLoad: (settings: object, deep: boolean) => boolean;
  readonly openMcpBridge: (server: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly env: ReadonlyArray<{ name: string; value: string }>;
  }) => { call: (name: string, args: object) => Promise<string>; close: () => void };
  readonly fitMessages: (
    messages: ReadonlyArray<{ role: string; content: string }>,
    budget: number,
    pinned?: number,
    options?: { readonly recent?: number; readonly note?: string },
  ) => Array<{ role: string; content: string }>;
  readonly estimateRequestTokens: (
    messages: ReadonlyArray<{ role: string; content: string }>,
  ) => number;
  readonly isReadOnlyCommand: (command: string) => boolean;
  readonly isWorkspaceCommand: (command: string) => boolean;
  readonly runAgentTool: (
    cwd: string,
    tool: string,
    args: Record<string, unknown>,
    approve: () => Promise<boolean>,
    lookupSecret?: (name: string) => Promise<string | undefined>,
    written?: Set<string>,
    cautious?: boolean,
  ) => Promise<string>;
  readonly ASSISTED: string;
  readonly DEEP: string;
  readonly DEEP_BUSY: string;
  readonly DEEP_REFUSED: string;
  readonly modelList: (
    available: ReadonlyArray<{ readonly id: string }> | undefined,
    deepId?: string,
  ) => Array<PickerModel>;
  readonly pickDeepModel: (ids: ReadonlyArray<string>) => string | undefined;
  readonly parseLmsModelIds: (stdout: string) => Array<string>;
  readonly parseLoadEstimate: (text: string) => {
    fits: boolean;
    totalGiB: number | undefined;
  };
  readonly parseMemoryPressure: (text: string) => number | undefined;
  readonly loadRefused: (text: string) => boolean;
  readonly judgeDeepFit: (input: {
    readonly estimate?: { readonly ok: boolean; readonly output: string };
    readonly freePercent?: number;
    readonly refusedAt?: number;
    readonly now?: number;
    readonly totalGiB?: number;
  }) => { ok: boolean; reason: string };
  readonly leaseState: (lease: unknown, now?: number) => string;
  readonly topMemoryUsers: (
    topOutput: string,
    psOutput: string,
  ) => Array<{ name: string; gib: number }>;
  readonly isVisionModel: (listing: unknown, id: string) => boolean;
  readonly stripThinking: (text: string) => string;
  readonly withNoThink: (messages: ReadonlyArray<OpenAiMessage>) => Array<OpenAiMessage>;
  readonly buildDescribeMessages: (
    request: string,
    images: ReadonlyArray<string>,
  ) => Array<OpenAiMessage>;
  readonly toTextOnlyHistory: (
    history: ReadonlyArray<HistoryEntry>,
    description: string,
    lastTurnChars?: number,
  ) => Array<HistoryEntry>;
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
  AGENT: AGENT_MODEL,
  ASSISTED,
  DEEP,
  DEEP_BUSY,
  DEEP_REFUSED,
  buildChatMessages,
  buildCheckPrompt,
  buildDescribeMessages,
  buildPlanPrompt,
  buildStepMessages,
  cleanCliOutput,
  isVisionModel,
  judgeDeepFit,
  leaseState,
  topMemoryUsers,
  loadRefused,
  modelList,
  orderSteps,
  parseLmsModelIds,
  parseLoadEstimate,
  parseMemoryPressure,
  parsePlan,
  parseSseLines,
  pickDeepModel,
  isReadOnlyCommand,
  isWorkspaceCommand,
  promptToUserTurn,
  runAgentTool,
  runLocalAgent,
  openMcpBridge,
  compactPage,
  isShortLoad,
  estimateRequestTokens,
  fitMessages,
  stripThinking,
  toTextOnlyHistory,
  withNoThink,
} = LocalChatUntyped as LocalChatModule;

const QWEN = "qwen3.8-27b-uncensored-mlx";
const memoryPressureOutput = (freePercent: number) =>
  [
    "The system has 25769803776 (1572864 pages with a page size of 16384).",
    "Pages free: 21000",
    "Swapouts: 120000",
    `System-wide memory free percentage: ${freePercent}%`,
  ].join("\n");
const TOP_OUTPUT = `Processes: 600 total
PID    MEM
101    7885M+
102    1900M
103    1228M
104    864M
105    200M`;
const PS_OUTPUT = `  101 /System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine
  102 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer
  103 /Library/Frameworks/Python.framework/Versions/3.11/Resources/Python.app/Contents/MacOS/Python job.py
  104 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  105 /Applications/Docker.app/Contents/MacOS/com.docker.backend`;
const TOP_USERS = "Docker VM 7.7 GB, Chrome 2.7 GB, Python job 1.2 GB";
const estimateOutput = (gib: number, fits: boolean) =>
  [
    `Model: ${QWEN}`,
    "Context Length: 8192",
    `Estimated GPU Memory:   ${gib} GiB`,
    `Estimated Total Memory: ${gib} GiB`,
    "",
    fits
      ? "Estimate: This model may be loaded based on your resource guardrails settings."
      : "Estimate: This model will fail to load based on your resource guardrails settings.",
  ].join("\n");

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

describe("local agent", () => {
  const scripted = (replies: ReadonlyArray<string>) => {
    const seen: string[] = [];
    let turn = 0;
    return {
      seen,
      complete: async (messages: ReadonlyArray<{ role: string; content: string }>) => {
        seen.push(messages.at(-1)!.content);
        return replies[turn++] ?? '{"tool":"final","args":{"text":"out of script"}}';
      },
    };
  };

  it("gets the repo map before the first code file it opens", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-map-first-"));
    NodeFS.writeFileSync(NodePath.join(dir, "greet.js"), "export function greet() {}\n");
    const read = '{"tool":"read_file","args":{"path":"greet.js"}}';
    const model = scripted([read, read, '{"tool":"final","args":{"text":"done"}}']);
    await runLocalAgent({
      cwd: dir,
      task: "t",
      complete: model.complete,
      approve: async () => true,
    });
    expect(model.seen[1]).toContain("RESULT of repo_map:\ngreet.js\n  1: export function greet()");
    expect(model.seen[2]).toContain("RESULT of read_file:\n1: export function greet()");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("drives the browser through T3's bridge when a task has the tools", async () => {
    // A stand-in bridge: answers each tool call with what it was asked.
    const fake = `require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      const body = method === "tools/call" ? { url: "https://a.test/", page: JSON.stringify(params) } : {};
      const result = { content: [{ type: "text", text: JSON.stringify(body) }], isError: params.name === "browser_click" };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
    });`;
    const bridge = openMcpBridge({ command: process.execPath, args: ["-e", fake], env: [] });
    const model = scripted([
      '{"tool":"browser_type","args":{"ref":"3","text":"hi"}}',
      '{"tool":"browser_click","args":{"ref":4}}',
      '{"tool":"final","args":{"text":"done"}}',
    ]);
    await runLocalAgent({
      cwd: NodeOS.tmpdir(),
      task: "t",
      complete: model.complete,
      approve: async () => false,
      browser: (tool: string, args: object) => bridge.call(tool, args),
    });
    bridge.close();
    expect(model.seen[1]).toContain('{"name":"browser_type","arguments":{"ref":3,"text":"hi"}}');
    expect(model.seen[2]).toContain("RESULT of browser_click:\nError:");
  });

  it("cuts a long page's text before its numbered elements, which the next step needs", () => {
    const elements = Array.from({ length: 40 }, (_, ref) => `[${ref}] button "b${ref}"`);
    const page = ["http://a.test/", "ELEMENTS", ...elements, "", "TEXT", "x\n".repeat(900)];
    const cut = compactPage(page.join("\n"), 1400);
    expect(cut).toContain('[39] button "b39"');
    expect(cut.length).toBeLessThan(1500);
    expect(cut).toContain("[page text cut]");
    expect(compactPage("short", 1400)).toBe("short");
  });

  it.each([
    ["deep loaded small on purpose", { context_length: 8192, parallel: 1 }, true, false],
    ["deep as LM Studio reloads it", { context_length: 8192, parallel: 4 }, true, true],
    ["the fast model loaded small", { context_length: 8192, parallel: 1 }, false, true],
    ["a full load", { context_length: 32768, parallel: 1 }, false, false],
  ])("tells a short load from a good one: %s", (_name, settings, deep, short) => {
    expect(isShortLoad(settings, deep)).toBe(short);
  });

  it("keeps reads inside the folder and runs commands only after approval", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    NodeFS.writeFileSync(NodePath.join(dir, "notes.txt"), "hello\n");
    const run = (approved: boolean) => {
      const model = scripted([
        '{"tool":"read_file","args":{"path":"../../etc/hosts"}}',
        '{"tool":"run","args":{"command":"ln -s notes.txt made.txt"}}',
        '{"tool":"final","args":{"text":"done"}}',
      ]);
      return runLocalAgent({
        cwd: dir,
        task: "t",
        complete: model.complete,
        approve: async () => approved,
      }).then((answer) => ({ answer, seen: model.seen }));
    };

    const declined = await run(false);
    expect(declined.answer).toBe("done");
    expect(declined.seen[1]).toContain("outside the folder");
    expect(declined.seen[2]).toContain("declined");
    expect(NodeFS.existsSync(NodePath.join(dir, "made.txt"))).toBe(false);

    await run(true);
    expect(NodeFS.existsSync(NodePath.join(dir, "made.txt"))).toBe(true);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["grep -rn TODO src", true],
    ["wc -l data/*.csv | sort", true],
    ["git log --oneline -5", true],
    ["find . -name '*.js'", true],
    ["find . -name x -delete", false],
    ["git push", false],
    ["cat a > b", false],
    ["ls && rm -rf x", false],
    ["grep x $(rm y)", false],
    ["sed -i s/a/b/ f", false],
    ["cat ~/.ssh/config", false],
    ["grep -r key /etc", false],
    ["cat ../secret", false],
    ["echo $GITHUB_TOKEN", false],
    ["wc -l f | awk '{print}'", true],
  ])("treats %s as read-only: %s", (command, readOnly) => {
    expect(isReadOnlyCommand(command)).toBe(readOnly);
  });

  it.each([
    ["git add -A", true],
    ["git commit -m fix", true],
    ["git push origin main", true],
    ["git pull --rebase", true],
    ["git push --force", false],
    ["git push origin +main", false],
    ["git push origin :main", false],
    ["git stash clear", false],
    ["git branch -D old", false],
    ["git reset --hard", false],
    ["mv a.js b.js", true],
    ["pnpm test", true],
    ["npm install left-pad", false],
    ["python3 -m pytest", true],
    ["python3 script.py", false],
    ["rm a.js", false],
    ["mv a.js /tmp/a.js", false],
    ["wc -l data/*.csv | awk 'NR>1 {print $2, $1}'", true],
    ["awk '{system(\"rm x\")}' f", false],
    ["awk '{print | \"sh\"}' f", false],
    ['echo "$HOME"', false],
  ])("runs %s without asking: %s", (command, allowed) => {
    expect(isWorkspaceCommand(command)).toBe(allowed);
  });

  it("runs the project's own scripts at once but asks before running one it just wrote", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    NodeFS.writeFileSync(NodePath.join(dir, "test.js"), "console.log('ok')\n");
    let asked = 0;
    const approve = async () => {
      asked += 1;
      return true;
    };
    const written = new Set<string>();
    expect(
      await runAgentTool(dir, "run", { command: "node test.js" }, approve, undefined, written),
    ).toContain("ok");
    expect(asked).toBe(0);
    await runAgentTool(
      dir,
      "write_file",
      { path: "new.js", content: "console.log(1)" },
      approve,
      undefined,
      written,
    );
    await runAgentTool(dir, "run", { command: "node new.js" }, approve, undefined, written);
    expect(asked).toBe(1);
    // The small model asks before anything that changes the folder.
    const cautious = (tool: string, args: Record<string, unknown>) =>
      runAgentTool(dir, tool, args, approve, undefined, written, true);
    await cautious("run", { command: "ls" });
    await cautious("run", { command: "touch other.js" });
    await cautious("write_file", { path: "other.js", content: "" });
    expect(asked).toBe(3);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("fills secrets only after approval and never shows their values", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    const lookup = async (name: string) => (name === "gh" ? "s3cr3t-value" : undefined);
    const command = { command: "echo token={{secret:gh}}" };
    expect(await runAgentTool(dir, "run", command, async () => false, lookup)).toContain(
      "declined",
    );
    const shown = await runAgentTool(dir, "run", command, async () => true, lookup);
    expect(shown).toContain("token=[secret]");
    expect(shown).not.toContain("s3cr3t-value");
    expect(
      await runAgentTool(dir, "run", { command: "echo {{secret:nope}}" }, async () => true, lookup),
    ).toContain('no Keychain item "kotrai-nope"');
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses a looping call, asks for a final answer at the limit, then stops", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    const model = scripted(
      Array.from({ length: 30 }, () => '{"tool":"list_dir","args":{"path":"."}}'),
    );
    const answer = await runLocalAgent({
      cwd: dir,
      task: "t",
      complete: model.complete,
      approve: async () => true,
    });
    expect(answer).toBe("The local model ran out of steps before finishing.");
    expect(model.seen).toHaveLength(21);
    expect(model.seen.at(-2)).toContain("last tool call");
    expect(model.seen.at(-1)).toContain("out of steps");
    expect(model.seen[2]).toContain("already made this exact call");
    expect(model.seen[3]).toContain("Not run: you already made this exact call 2 times");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});

describe("rtk", () => {
  // Rewrites git commands, as the real one does with exit 3, and has nothing for the rest.
  const FAKE_RTK = `#!/bin/sh
if [ "$1" = rewrite ]; then
  case "$2" in git*) echo "rtk $2"; exit 3 ;; *) exit 1 ;; esac
fi
echo "short: $*"
exit 7
`;

  it.each([
    [
      "through rtk when it has a shorter form, keeping the exit code",
      true,
      "git status",
      "exit 7\nshort: git status\n",
    ],
    ["as written when rtk has nothing for it", true, "echo raw", "exit 0\nraw\n"],
    [
      "as written, secret and all, when it holds one",
      true,
      "echo git {{secret:k}}",
      "exit 0\ngit [secret]\n",
    ],
    ["as written when rtk isn't installed", false, "echo git", "exit 0\ngit\n"],
  ])("runs a command %s", async (_name, installed, command, output) => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-rtk-"));
    try {
      NodeFS.writeFileSync(NodePath.join(home, "rtk"), FAKE_RTK, { mode: 0o755 });
      // The command runs in a login shell, so the fake goes on PATH from its profile.
      for (const profile of [".profile", ".zprofile"])
        NodeFS.writeFileSync(
          NodePath.join(home, profile),
          `echo profile noise\n${installed ? `export PATH="${home}:$PATH"` : ""}\n`,
        );
      vi.stubEnv("HOME", home);
      vi.stubEnv("ZDOTDIR", home);
      const shown = await runAgentTool(
        home,
        "run",
        { command },
        async () => true,
        async () => "hunter2",
      );
      expect(shown.replace("profile noise\n", "")).toBe(output);
    } finally {
      vi.unstubAllEnvs();
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("repo map", () => {
  it("outlines code with the most used file first, inside its cap and the folder", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-map-"));
    const write = (path: string, text: string) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, path)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(dir, path), text);
    };
    try {
      write("a/first.js", 'import { shared } from "../z/core.js";\nexport function first() {}\n');
      write("b/second.py", "from core import shared\n\ndef second():\n    return shared()\n");
      write("z/core.js", "export function shared() {\n  return 1;\n}\n");
      write("node_modules/dep/index.js", "export function hidden() {}\n");
      const map = (args: Record<string, unknown>) =>
        runAgentTool(dir, "repo_map", args, async () => false);

      const all = await map({});
      expect(all.split("\n").slice(0, 2)).toEqual(["z/core.js", "  1: export function shared()"]);
      expect(all).toContain("b/second.py\n  3: def second()");
      expect(all).not.toContain("hidden");
      expect((await map({ focus: "second" })).split("\n")[0]).toBe("b/second.py");
      expect(await map({ path: ".." })).toContain("outside the folder");
      expect(await map({ path: "z/core.js" })).toBe("Error: give a folder.");
      const outside = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-map-out-"));
      NodeFS.writeFileSync(NodePath.join(outside, "config.js"), "export const leaked = 1;\n");
      NodeFS.mkdirSync(NodePath.join(dir, "linked"));
      NodeFS.writeFileSync(NodePath.join(dir, "linked", "config.js"), "");
      NodeChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
      NodeChildProcess.execFileSync("git", ["add", "linked/config.js"], { cwd: dir });
      NodeFS.rmSync(NodePath.join(dir, "linked"), { recursive: true });
      NodeFS.symlinkSync(outside, NodePath.join(dir, "linked"));
      expect(await map({})).not.toContain("leaked");
      NodeFS.rmSync(outside, { recursive: true, force: true });

      for (let i = 0; i < 300; i += 1) write(`many/file${i}.js`, `export function f${i}() {}\n`);
      const big = await map({});
      expect(big.length).toBeLessThanOrEqual(6000);
      expect(big).toMatch(/\(\d+ more files; /);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("token budget", () => {
  const exchange = (name: string, size: number) => [
    { role: "assistant", content: `call ${name}` },
    { role: "user", content: `RESULT ${name}\n${"x\n".repeat(size / 2)}` },
  ];
  const request = [
    { role: "system", content: "sys" },
    { role: "user", content: "Task: tidy up" },
    ...exchange("one", 4000),
    ...exchange("two", 4000),
    ...exchange("three", 400),
  ];

  it("folds the oldest exchanges into the task and keeps the newest whole", () => {
    const fitted = fitMessages(request, 600, 2);
    expect(fitted.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(fitted[1]!.content).toMatch(/^Task: tidy up\n\nEarlier in this chat.*call one/s);
    expect(fitted.slice(2)).toEqual(request.slice(-2));
    expect(estimateRequestTokens(fitted)).toBeLessThanOrEqual(600);
    expect(fitMessages(request, 100_000, 2)).toBe(request);
  });

  it("cuts the middle of the newest result when folding is not enough", () => {
    const fitted = fitMessages([...request.slice(0, 2), ...exchange("big", 40_000)], 1000, 2);
    expect(fitted[3]!.content).toMatch(/^RESULT big\n.*\[\.\.\. \d+ lines cut \.\.\.\].*x\n$/s);
    expect(estimateRequestTokens(fitted)).toBeLessThanOrEqual(1000);
  });

  it("cuts a long task before a shorter new result", () => {
    const long = [
      { role: "system", content: "sys" },
      { role: "user", content: "t ".repeat(8000) },
      ...exchange("new", 2000),
    ];
    const fitted = fitMessages(long, 3000, 2, { recent: 3 });
    expect(fitted.at(-1)).toEqual(long.at(-1));
    expect(estimateRequestTokens(fitted)).toBeLessThanOrEqual(3000);
  });

  it("still shrinks a text whose saved-output marker is longer than what a cut would save", () => {
    const marker = `[... 2 lines cut, full output at ${"p".repeat(290)} ...]`;
    const long = [...request.slice(0, 2), { role: "assistant", content: "call" }];
    long.push({ role: "user", content: `${marker}${"x".repeat(320)}` });
    expect(fitMessages(long, 20, 2).at(-1)!.content.length).toBeLessThanOrEqual(600);
  });

  it("reports what happened when the model can't be readied again part way", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    let steps = 0;
    const answer = await runLocalAgent({
      cwd: dir,
      task: "tidy up",
      context: async () => {
        if (steps > 0) throw new Error("memory would drop to 9% free (need 25%)");
        return 32768;
      },
      complete: async () => {
        steps += 1;
        return '{"tool":"write_file","args":{"path":"a.txt","content":"hi"}}';
      },
      approve: async () => true,
    });
    expect(answer).toBe(
      'Stopped part way, after 1 step: memory would drop to 9% free (need 25%). Files in play: a.txt (written). Send "continue" to carry on.',
    );
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the last few steps and the files in play, cutting results before dropping them", () => {
    const saved = `head\n${"x\n".repeat(1500)}[... 9 lines cut, full output at /tmp/out.txt ...]\n${"y\n".repeat(1500)}`;
    const long = [
      ...request.slice(0, 2),
      ...exchange("old", 6000),
      ...exchange("one", 400),
      { role: "assistant", content: "call two" },
      { role: "user", content: saved },
      ...exchange("three", 400),
    ];
    const fitted = fitMessages(long, 900, 2, { recent: 3, note: "Files in play: a.js" });
    expect(fitted).toHaveLength(8);
    expect(fitted[1]!.content).toMatch(/^Task: tidy up\n.*call old.*Files in play: a\.js$/s);
    expect(fitted[5]!.content).toContain("lines cut, full output at /tmp/out.txt");
    expect(fitted.at(-1)).toEqual(long.at(-1));
    expect(estimateRequestTokens(fitted)).toBeLessThanOrEqual(900);
  });

  it("measures the context before every step and names the files it folded away", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    NodeFS.writeFileSync(NodePath.join(dir, "notes.txt"), "line\n".repeat(150));
    const sent: Array<ReadonlyArray<{ role: string; content: string }>> = [];
    await runLocalAgent({
      cwd: dir,
      task: "tidy up",
      // LM Studio holds a much shorter copy by the fifth step.
      context: async () => (sent.length < 4 ? 32768 : 2048),
      complete: async (messages) => {
        sent.push([...messages]);
        return sent.length < 5
          ? `{"tool":"read_file","args":{"path":"notes.txt","start_line":${sent.length}}}`
          : '{"tool":"final","args":{"text":"done"}}';
      },
      approve: async () => true,
    });
    expect(sent[3]).toHaveLength(8);
    expect(estimateRequestTokens(sent[4]!)).toBeLessThanOrEqual(1433);
    expect(sent[4]![1]!.content).toContain("Files in play: notes.txt (read)");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["once, with a smaller request", 1, "done"],
    ["only once", 2, "Context size has been exceeded."],
  ])("retries a full context %s", async (_name, failures, outcome) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    const sizes: Array<number> = [];
    const answer = await runLocalAgent({
      cwd: dir,
      task: "t ".repeat(4000),
      complete: async (messages) => {
        sizes.push(estimateRequestTokens(messages));
        if (sizes.length <= failures) throw new Error("Context size has been exceeded.");
        return '{"tool":"final","args":{"text":"done"}}';
      },
      approve: async () => true,
    }).catch((error: Error) => error.message);
    expect(answer).toBe(outcome);
    expect(sizes).toHaveLength(2);
    expect(sizes[1]).toBeLessThan(sizes[0]! * 0.6);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("saves a long tool result whole and lets read_file and search open it", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-agent-"));
    const saved = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-outputs-"));
    vi.stubEnv("LOCAL_OUTPUT_DIR", saved);
    try {
      NodeFS.writeFileSync(
        NodePath.join(dir, "long.txt"),
        Array.from({ length: 190 }, (_, i) => `row ${i} ${"-".repeat(60)}`).join("\n"),
      );
      const tool = (name: string, args: Record<string, unknown>) =>
        runAgentTool(dir, name, args, async () => true);
      const shown = await tool("read_file", { path: "long.txt" });
      expect(shown).toContain("1: row 0 ");
      expect(shown).toContain("190: row 189 ");
      const file = /\d+ lines cut, full output at (\S+) \.\.\./.exec(shown)![1]!;
      expect(await tool("search", { pattern: "row 95 ", path: file })).toContain("row 95 ");
      expect(await tool("read_file", { path: file, start_line: 96 })).toContain("row 95 ");
      expect(await tool("list_dir", { path: saved })).toContain("outside the folder");
      // Another folder's thread can't open it.
      expect(
        await runAgentTool(saved + "-other", "read_file", { path: file }, async () => true),
      ).toContain("outside the folder");
      expect(await tool("read_file", { path: "/etc/hosts" })).toContain("outside the folder");
    } finally {
      vi.unstubAllEnvs();
      NodeFS.rmSync(dir, { recursive: true, force: true });
      NodeFS.rmSync(saved, { recursive: true, force: true });
    }
  });
});

describe("local models", () => {
  it("advertises the deep model only when Qwen is installed, without a duplicate basic entry", () => {
    const available = [{ id: "gemma-4-e4b-it" }, { id: QWEN }, { id: "nomic-embed" }];
    expect(modelList(available, QWEN).map((model) => model.modelId)).toEqual([
      "gemma-basic",
      "gemma-assisted",
      DEEP,
      AGENT_MODEL,
    ]);
    expect(modelList(available, QWEN)[2]!.name).toBe("Deep (local)");
    expect(modelList([{ id: "gemma-4-e4b-it" }], undefined).map((model) => model.modelId)).toEqual([
      "gemma-basic",
      "gemma-assisted",
      AGENT_MODEL,
    ]);
  });

  it("finds Qwen 3.8 27B in the server list or lms ls output", () => {
    expect(pickDeepModel(["qwen3-4b", "gemma-4-e4b-it", "Qwen3.8-27B-Uncensored-MLX-4bit"])).toBe(
      "Qwen3.8-27B-Uncensored-MLX-4bit",
    );
    expect(pickDeepModel(["qwen3-4b", "qwen3.8-8b"])).toBeUndefined();
    expect(pickDeepModel(["huihui-qwen3.8-27b-abliterated", "huihui-qwen3.5-9b-abliterated"])).toBe(
      "huihui-qwen3.5-9b-abliterated",
    );
    expect(parseLmsModelIds(JSON.stringify([{ modelKey: QWEN }, { path: "a/b" }]))).toEqual([
      QWEN,
      "a/b",
    ]);
    expect(parseLmsModelIds(`${QWEN}   27B   16 GB\ngemma-4-e4b-it  4B  5 GB\n`)).toEqual([
      QWEN,
      "gemma-4-e4b-it",
    ]);
  });

  it("reads LM Studio's load estimate and memory_pressure, and only allows Qwen when both agree", () => {
    expect(parseLoadEstimate(estimateOutput(20.97, false))).toEqual({
      fits: false,
      totalGiB: 20.97,
    });
    expect(parseLoadEstimate(estimateOutput(14.52, true))).toEqual({ fits: true, totalGiB: 14.52 });
    expect(parseLoadEstimate("")).toEqual({ fits: true, totalGiB: undefined });
    expect(parseMemoryPressure(memoryPressureOutput(71))).toBe(71);
    expect(parseMemoryPressure("command not found")).toBeUndefined();
    expect(
      loadRefused("Error: Model loading was stopped due to insufficient system resources."),
    ).toBe(true);

    // Measured on the 24 GB Mac: 15.17 GiB at 64% free crashed it; 11.61 GiB at 81% free ran.
    const big = { ok: true, output: estimateOutput(15.17, true) };
    const small = { ok: true, output: estimateOutput(11.61, true) };
    expect(judgeDeepFit({ estimate: small, freePercent: 81, totalGiB: 24 })).toEqual({
      ok: true,
      reason: "",
    });
    expect(judgeDeepFit({ estimate: big, freePercent: 64, totalGiB: 24 })).toEqual({
      ok: false,
      reason: "memory would drop to 1% free (need 25%)",
    });
    expect(judgeDeepFit({ estimate: small, freePercent: 66, totalGiB: 24 }).ok).toBe(false);
    expect(judgeDeepFit({ estimate: small }).ok).toBe(true);
    expect(judgeDeepFit({}).ok).toBe(true);
    expect(judgeDeepFit({ freePercent: 24 }).ok).toBe(false);
    expect(
      judgeDeepFit({
        estimate: { ok: true, output: estimateOutput(20.97, false) },
        freePercent: 71,
      }),
    ).toEqual({ ok: false, reason: "LM Studio estimates it won't fit (needs ~20.97 GiB)" });
    expect(
      judgeDeepFit({ estimate: { ok: false, output: "unknown flag" }, freePercent: 71 }).ok,
    ).toBe(false);
    expect(judgeDeepFit({ refusedAt: 1000, now: 1000 + 4 * 60000 }).ok).toBe(false);
    expect(judgeDeepFit({ refusedAt: 1000, now: 1000 + 6 * 60000 }).ok).toBe(true);
  });

  it("keeps the deep lease only while deep work is recent", () => {
    expect(leaseState(null)).toBe("none");
    expect(leaseState({ model: QWEN, swappingAt: 1000 }, 2000)).toBe("swapping");
    // A swapper that died stops blocking the others.
    expect(leaseState({ model: QWEN, swappingAt: 1000 }, 1000 + 2 * 60000)).toBe("none");
    expect(leaseState({ model: QWEN, usedAt: 1000 }, 1000 + 4 * 60000)).toBe("deep");
    expect(leaseState({ model: QWEN, usedAt: 1000 }, 1000 + 6 * 60000)).toBe("expired");
  });

  it("names the apps using the most memory", () => {
    expect(topMemoryUsers(TOP_OUTPUT, PS_OUTPUT)).toMatchObject([
      { name: "Docker VM" },
      { name: "Chrome" },
      { name: "Python job" },
    ]);
  });

  it("knows a vision model from LM Studio's listing and switches off thinking for a retry", () => {
    const listing = {
      data: [
        { id: QWEN, type: "vlm" },
        { id: "gemma-4-e4b-it", type: "llm" },
      ],
    };
    expect(isVisionModel(listing, QWEN)).toBe(true);
    expect(isVisionModel(listing, "gemma-4-e4b-it")).toBe(false);
    expect(isVisionModel(undefined, QWEN)).toBe(false);
    expect(stripThinking("<think>a</think> answer")).toBe("answer");
    expect(stripThinking("<think>ran out of tokens")).toBe("");
    const retried = withNoThink([
      { role: "system", content: "sys" },
      { role: "user", content: "old" },
      { role: "assistant", content: "ok" },
      {
        role: "user",
        content: [
          { type: "text", text: "new" },
          { type: "image_url", image_url: { url: "img" } },
        ],
      },
    ]);
    expect(retried[1]!.content).toBe("old");
    expect(JSON.stringify(retried[3]!.content)).toContain('"text":"new\\n\\n/no_think"');
  });

  it("asks Gemma for an image description and hands Qwen text only", () => {
    const [, describe] = buildDescribeMessages("What does this chart say?", ["img1"]);
    expect(JSON.stringify(describe)).toContain("img1");
    expect(JSON.stringify(describe)).toContain("What does this chart say?");

    const history = toTextOnlyHistory(
      [
        { role: "user", content: "earlier", images: ["old"] },
        { role: "assistant", content: "ok" },
        { role: "user", content: `q${"x".repeat(100)}`, images: ["img1"] },
      ],
      "A bar chart with three bars",
      50,
    );
    expect(history.every((entry) => entry.images?.length === 0)).toBe(true);
    expect(history[0]!.content).toContain("1 image(s) were attached here");
    expect(history[2]!.content).toContain("[truncated: 51 more characters not shown]");
    expect(history[2]!.content).toMatch(/written by Gemma\]\nA bar chart with three bars$/);
  });
});

interface FakeModel {
  readonly url: string;
  readonly requests: Array<{
    reasoning_effort?: string;
    model: string;
    messages: Array<{ role: string; content: unknown }>;
    max_tokens: number;
  }>;
  readonly close: () => Promise<void>;
}

const DEFAULT_MODELS = ["gemma-4-e4b-it", "nomic-embed", "qwen3-4b"];

async function startFakeModel(
  models = DEFAULT_MODELS,
  { vision = [] as ReadonlyArray<string>, loadedContext = {} as Record<string, number> } = {},
): Promise<FakeModel> {
  const requests: FakeModel["requests"] = [];
  const server = NodeHttp.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/api/v0/models") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: models.map((id) => ({ id, type: vision.includes(id) ? "vlm" : "llm" })),
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/api/v1/models") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          models: Object.entries(loadedContext).map(([id, context]) => ({
            loaded_instances: [{ id, config: { context_length: context } }],
          })),
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: models.map((id) => ({ id })),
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
      // Too big the first time, as LM Studio says it: a 400, or an error inside a 200 stream.
      const full = /FULL(400|STREAM)/.exec(last)?.[1];
      if (full && requests.length === 1) {
        const error = { error: { message: "Context size has been exceeded." } };
        res.writeHead(full === "400" ? 400 : 200);
        res.end(full === "400" ? JSON.stringify(error) : `data: ${JSON.stringify(error)}\n\n`);
        return;
      }
      // A tool step is one unstreamed JSON reply.
      if (request.response_format?.json_schema?.name === "agent_step") {
        // SHRINK: LM Studio swaps in a short copy of the model while the first step's tool runs.
        const shrink = requests.length === 1 && last.includes("SHRINK");
        if (shrink) loadedContext[request.model] = 8192;
        const content = JSON.stringify(
          shrink
            ? { tool: "list_dir", args: { path: "." } }
            : { tool: "final", args: { text: "Done with tools" } },
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunk = (text: string) =>
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
      const step = /Your step: ([^"\\]+)/.exec(last);
      if (last.includes("HOLD")) {
        chunk("partial");
        return;
      }
      if (last.includes("THINKLONG") && !last.includes("/no_think")) {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "thinking…" } }] })}\n\n`,
        );
        res.end("data: [DONE]\n\n");
        return;
      }
      res.write(": keep-alive\n\n");
      if (last.includes("Reply with ONLY JSON")) {
        chunk(JSON.stringify(FAKE_PLAN));
      } else if (last.includes("Write the final answer for the user")) {
        const ok = last.includes("out:Write the word") && last.includes("out:Uppercase the word");
        chunk(`Checked by ${request.model}: ${ok ? "WORD" : "missing step outputs"}`);
      } else if (last.includes("Describe the attached image")) {
        chunk("A red square");
      } else if (step) {
        chunk("out:");
        chunk(step[1]!);
      } else {
        chunk("Hello ");
        chunk("there");
      }
      res.write(
        `data: ${JSON.stringify({ choices: [], model: request.model, usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`,
      );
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

const FAKE_PLAN = {
  steps: [
    { id: "b", instruction: "Uppercase the word", needs: ["a"] },
    { id: "a", instruction: "Write the word", needs: [] },
  ],
  final: "Return the uppercased word",
};

// A fake `lms`: logs each call, keeps loaded models in a file, and estimates or refuses per its mode.
const FAKE_LMS = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = path.dirname(process.argv[1]);
const state = path.join(dir, "loaded.txt");
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, "calls.log"), args.join(" ") + "\\n");
const swapping = (args[0] === "unload" || args[0] === "load") && !args.includes("--estimate-only");
if (swapping && !fs.existsSync(path.join(dir, "../../.kotrai-local/deep.json.lock")))
  fs.appendFileSync(path.join(dir, "calls.log"), "unlocked " + args[0] + "\\n");
const loaded = fs.existsSync(state) ? fs.readFileSync(state, "utf8").split("\\n").filter(Boolean) : [];
const save = (ids) => fs.writeFileSync(state, ids.join("\\n"));
const mode = fs.readFileSync(path.join(dir, "mode.txt"), "utf8").trim();
if (args[0] === "ps" && args[1] === "--json") {
  const looks = path.join(dir, "looks.txt");
  const seen = fs.existsSync(looks) ? Number(fs.readFileSync(looks, "utf8")) : 0;
  fs.writeFileSync(looks, String(seen + 1));
  const status = mode === "busy" && seen < 2 ? "generating" : "idle";
  process.stdout.write(JSON.stringify(loaded.map((id) => ({ identifier: id, status, queued: 0 }))));
} else if (args[0] === "ps") process.stdout.write(loaded.join("\\n"));
if (args[0] === "unload") save(loaded.filter((id) => id !== args[1]));
if (args[0] === "load" && args.includes("--estimate-only")) {
  process.stdout.write(${JSON.stringify(estimateOutput(14.52, true))}.replace("may be loaded", mode === "too-big" || (mode === "tight" && args.includes("32768")) ? "will fail to load" : "may be loaded"));
} else if (args[0] === "load") {
  if (mode === "refuse" && /qwen/i.test(args[1])) {
    process.stderr.write("Error: Model loading was stopped due to insufficient system resources.");
    process.exit(1);
  }
  save([...loaded, args[1]]);
}
`;

// A fake SDK beside the fake `lms`: logs the load it was asked for, or rejects a setting.
const fakeSdk = (lmsDir: string, rejects: boolean) => `
import * as fs from "node:fs";
export class LMStudioClient {
  llm = {
    load: async (model, { ttl, config }) => {
      fs.appendFileSync(${JSON.stringify(NodePath.join(lmsDir, "calls.log"))}, "sdk " + model + " " + ttl + " " + JSON.stringify(config) + "\\n");
      if (${rejects}) throw new Error("Unrecognized key(s) in object: 'maxParallelPredictions'");
      fs.appendFileSync(${JSON.stringify(NodePath.join(lmsDir, "loaded.txt"))}, "\\n" + model);
    },
  };
  async [Symbol.asyncDispose]() {}
}
`;

function startAgent(
  env: Record<string, string>,
  {
    freePercent = 71,
    lms,
    loaded = [],
    sdk,
    elicit,
  }: {
    freePercent?: number;
    lms?: "fits" | "too-big" | "tight" | "refuse" | "busy";
    sdk?: "takes" | "rejects";
    loaded?: ReadonlyArray<string>;
    /** Answers the agent's questions; without it the client says it can't be asked. */
    elicit?: (message: string, setFree: (percent: number) => void) => string;
  } = {},
) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-chat-home-"));
  // Fake memory_pressure so the memory guard sees the same Mac on every OS.
  const bin = NodePath.join(home, "bin");
  NodeFS.mkdirSync(bin);
  const setFree = (percent: number) =>
    NodeFS.writeFileSync(NodePath.join(home, "pressure.txt"), memoryPressureOutput(percent));
  setFree(freePercent);
  NodeFS.writeFileSync(
    NodePath.join(bin, "memory_pressure"),
    `#!/bin/sh\nexec /bin/cat '${NodePath.join(home, "pressure.txt")}'\n`,
    { mode: 0o755 },
  );
  // Every fake Mac has a nearly full swap, which must never block a load by itself.
  NodeFS.writeFileSync(
    NodePath.join(home, "swap.txt"),
    "total = 1000.00M  used = 960.00M  free = 40.00M",
  );
  NodeFS.writeFileSync(NodePath.join(home, "top.txt"), TOP_OUTPUT);
  NodeFS.writeFileSync(NodePath.join(home, "ps.txt"), PS_OUTPUT);
  for (const [name, file] of [
    ["sysctl", "swap.txt"],
    ["top", "top.txt"],
    ["ps", "ps.txt"],
  ]) {
    NodeFS.writeFileSync(
      NodePath.join(bin, name!),
      `#!/bin/sh\nexec /bin/cat '${NodePath.join(home, file!)}'\n`,
      { mode: 0o755 },
    );
  }
  // Without `lms`, HOME has no ~/.lmstudio, so the agent never runs a real one.
  const lmsDir = NodePath.join(home, ".lmstudio", "bin");
  if (lms) {
    NodeFS.mkdirSync(lmsDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(lmsDir, "lms"), FAKE_LMS, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(lmsDir, "mode.txt"), lms);
    NodeFS.writeFileSync(NodePath.join(lmsDir, "loaded.txt"), loaded.join("\n"));
  }
  const sdkPath = NodePath.join(home, "sdk.mjs");
  if (sdk) NodeFS.writeFileSync(sdkPath, fakeSdk(lmsDir, sdk === "rejects"));
  const child = NodeChildProcess.spawn(process.execPath, [AGENT], {
    env: {
      PATH: `${bin}${NodePath.delimiter}${process.env.PATH ?? ""}`,
      HOME: home,
      LOCAL_TOTAL_GIB: "64",
      LOCAL_SWAP_POLL_MS: "5",
      ...(sdk ? { LOCAL_LMSTUDIO_SDK: sdkPath } : {}),
      ...env,
    },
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
        text: message.params.update.content?.text ?? message.params.update.title ?? "",
      };
      notifications.push(update);
      for (const listener of listeners) listener(update);
    } else if (message.method === "elicitation/create" && elicit) {
      const next = elicit(message.params.message, setFree);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { action: "accept", content: { next } } })}\n`,
      );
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
    lmsCalls: () =>
      NodeFS.readFileSync(NodePath.join(lmsDir, "calls.log"), "utf8").trim().split("\n"),
    usageModels: () =>
      NodeFS.readFileSync(NodePath.join(home, ".kotrai-local", "usage.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).model),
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

const chips = (notifications: ReadonlyArray<Notification>) =>
  notifications
    .filter((update) => update.sessionUpdate === "tool_call")
    .map((update) => update.text);

const thoughts = (notifications: ReadonlyArray<Notification>) =>
  notifications
    .filter((update) => update.sessionUpdate === "agent_thought_chunk")
    .map((update) => update.text.trim());

async function openSession(
  agent: ReturnType<typeof startAgent>,
  modelId: string,
  { canAsk = false } = {},
) {
  await agent.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: canAsk ? { elicitation: { form: {} } } : {},
  });
  const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
  await agent.request("session/set_model", { sessionId: result.sessionId, modelId });
  return result as { sessionId: string; models: { availableModels: Array<PickerModel> } };
}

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
        ["local-agent", "Local agent (tools)"],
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
      expect(model.requests[0]!.reasoning_effort).toBe("none");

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

  it("plans with local Qwen and keeps it loaded for the steps and the check", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url });
      const { sessionId, models } = await openSession(agent, ASSISTED);
      expect(models.availableModels.map((entry) => entry.modelId)).toEqual([
        "gemma-basic",
        "gemma-assisted",
        DEEP,
        AGENT_MODEL,
      ]);
      await agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "Write a word, then uppercase it" }],
      });
      expect(model.requests.map((request) => request.model)).toEqual([QWEN, QWEN, QWEN, QWEN]);
      expect(thoughts(agent.notifications)).toEqual([
        "Planning with Qwen (local)…",
        "Step 1/2: Write the word",
        "Step 2/2: Uppercase the word",
        "Checking with Qwen (local)…",
      ]);
      expect(messageText(agent.notifications)).toBe(`Checked by ${QWEN}: WORD`);
      expect(agent.usageModels()).toEqual(model.requests.map((request) => request.model));
    } finally {
      await model.close();
    }
  });

  it("answers deep turns with Qwen, describing images with Gemma first", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url });
      const { sessionId } = await openSession(agent, DEEP);
      await agent.request("session/prompt", {
        sessionId,
        prompt: [
          { type: "text", text: "What is this?" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ],
      });
      expect(model.requests.map((request) => [request.model, request.max_tokens])).toEqual([
        ["gemma-4-e4b-it", 700],
        [QWEN, 2500],
      ]);
      expect(JSON.stringify(model.requests[0]!.messages)).toContain("data:image/png;base64,AAAA");
      const deepRequest = JSON.stringify(model.requests[1]!.messages);
      expect(deepRequest).not.toContain("image_url");
      expect(deepRequest).toContain("A red square");
      expect(thoughts(agent.notifications)).toEqual([
        "Qwen reads text only, so Gemma is describing the image first.",
      ]);
      expect(messageText(agent.notifications)).toBe("Hello there");
    } finally {
      await model.close();
    }
  });

  it.each([
    // The agent falls back by itself; Deep does only when the user picks E4B.
    ["local-agent", `${DEEP_BUSY} · top: ${TOP_USERS}`],
    [DEEP, "Ran on Gemma E4B, as you chose"],
  ])("runs a busy %s turn with tools on E4B and shows the notice as a chip", async (mode, chip) => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent(
        { LOCAL_MODEL_URL: model.url },
        { freePercent: 10, elicit: () => "e4b" },
      );
      const { sessionId } = await openSession(agent, mode, { canAsk: true });
      for (const text of ["ok do it", "continue"]) {
        await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
      }
      expect(messageText(agent.notifications)).toBe("Done with toolsDone with tools");
      expect(chips(agent.notifications)).toEqual([chip, chip]);
      expect(model.requests.map((request) => request.model)).toEqual([
        "gemma-4-e4b-it",
        "gemma-4-e4b-it",
      ]);
    } finally {
      await model.close();
    }
  });

  it("keeps a busy image turn on E4B's vision chat", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent(
        { LOCAL_MODEL_URL: model.url },
        { freePercent: 10, elicit: () => "e4b" },
      );
      const { sessionId } = await openSession(agent, DEEP, { canAsk: true });
      await agent.request("session/prompt", {
        sessionId,
        prompt: [
          { type: "text", text: "What is this?" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ],
      });
      expect(JSON.stringify(model.requests[0]!.messages)).toContain("data:image/png;base64,AAAA");
      expect(messageText(agent.notifications)).toBe("Hello there");
      expect(chips(agent.notifications)).toEqual(["Ran on Gemma E4B, as you chose"]);
    } finally {
      await model.close();
    }
  });

  it("sends images straight to Qwen when LM Studio lists it as a vision model", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN], { vision: [QWEN] });
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url });
      const { sessionId } = await openSession(agent, DEEP);
      await agent.request("session/prompt", {
        sessionId,
        prompt: [
          { type: "text", text: "What is this?" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ],
      });
      expect(model.requests.map((request) => request.model)).toEqual([QWEN]);
      expect(JSON.stringify(model.requests[0]!.messages)).toContain("data:image/png;base64,AAAA");
      expect(thoughts(agent.notifications)).toEqual([]);
      expect(messageText(agent.notifications)).toBe("Hello there");
    } finally {
      await model.close();
    }
  });

  it("defaults to Qwen, unloads it five idle minutes after a job, and retries an all-thinking reply once", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url }, { lms: "fits" });
      await agent.request("initialize", { protocolVersion: 1 });
      const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
      expect(result.models.currentModelId).toBe(DEEP);
      await agent.request("session/prompt", {
        sessionId: result.sessionId,
        prompt: [{ type: "text", text: "THINKLONG puzzle" }],
      });
      expect(agent.lmsCalls().filter((call) => call.startsWith("load"))).toEqual([
        `load ${QWEN} --context-length 32768 --parallel 1 --estimate-only`,
        `load ${QWEN} --context-length 32768 --parallel 1 --ttl 300 -y`,
      ]);
      expect(model.requests.map((request) => request.model)).toEqual([QWEN, QWEN]);
      expect(JSON.stringify(model.requests[1]!.messages.at(-1))).toContain("/no_think");
      expect(model.requests.map((request) => request.reasoning_effort)).toEqual(["none", "none"]);
      expect(messageText(agent.notifications)).toBe("Hello there");
    } finally {
      await model.close();
    }
  });

  it("uses E4B when LM Studio estimates Qwen won't fit", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url }, { lms: "too-big" });
      const { sessionId } = await openSession(agent, AGENT_MODEL);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(messageText(agent.notifications)).toBe("Done with tools");
      expect(chips(agent.notifications)).toEqual([`${DEEP_BUSY} · top: ${TOP_USERS}`]);
      expect(agent.lmsCalls().filter((call) => call.startsWith("load"))).toEqual([
        ...[32768, 24576, 16384, 8192].map(
          (context) => `load ${QWEN} --context-length ${context} --parallel 1 --estimate-only`,
        ),
        "load gemma-4-e4b-it --context-length 32768 --parallel 1 --estimate-only",
        "load gemma-4-e4b-it --context-length 16384 --parallel 1 --estimate-only",
        "load gemma-4-e4b-it --context-length 16384 --parallel 1 --ttl 600 -y",
      ]);
    } finally {
      await model.close();
    }
  });

  it("falls back to Gemma when a real Qwen load is refused, and doesn't retry for a while", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url }, { lms: "refuse" });
      const { sessionId } = await openSession(agent, AGENT_MODEL);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(chips(agent.notifications)).toEqual([`${DEEP_REFUSED} · top: ${TOP_USERS}`]);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(chips(agent.notifications).at(-1)).toBe(`${DEEP_BUSY} · top: ${TOP_USERS}`);
      expect(messageText(agent.notifications)).toBe("Done with toolsDone with tools");
      expect(agent.lmsCalls().filter((call) => call.startsWith(`load ${QWEN}`))).toHaveLength(2);
      expect(model.requests.map((request) => request.model)).toEqual([
        "gemma-4-e4b-it",
        "gemma-4-e4b-it",
      ]);
    } finally {
      await model.close();
    }
  });

  it("swaps E4B out for Qwen only once E4B is idle, then sends small jobs to Qwen", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent(
        { LOCAL_MODEL_URL: model.url },
        { lms: "busy", loaded: ["gemma-4-e4b-it"] },
      );
      const { sessionId } = await openSession(agent, DEEP);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      await agent.request("session/set_model", { sessionId, modelId: "gemma-basic" });
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(agent.lmsCalls().filter((call) => call !== "ps" && !call.startsWith("ls"))).toEqual([
        "ps --json",
        "ps --json",
        "ps --json",
        "unload gemma-4-e4b-it",
        `load ${QWEN} --context-length 32768 --parallel 1 --estimate-only`,
        `load ${QWEN} --context-length 32768 --parallel 1 --ttl 300 -y`,
      ]);
      expect(model.requests.map((request) => request.model)).toEqual([QWEN, QWEN]);
    } finally {
      await model.close();
    }
  });

  const settings = (context: number) =>
    `{"contextLength":${context},"flashAttention":true,"llamaKCacheQuantizationType":"q8_0","llamaVCacheQuantizationType":"q8_0","maxParallelPredictions":1}`;
  const estimate = (context: number) =>
    `load ${QWEN} --context-length ${context} --parallel 1 --estimate-only`;

  it.each([
    [
      "through the SDK, at the largest context that fits",
      "takes",
      [estimate(32768), estimate(24576), `sdk ${QWEN} 300 ${settings(24576)}`],
    ],
    [
      "the old way when the SDK rejects a setting",
      "rejects",
      [
        estimate(32768),
        estimate(24576),
        `sdk ${QWEN} 300 ${settings(24576)}`,
        `load ${QWEN} --context-length 24576 --parallel 1 --ttl 300 -y`,
      ],
    ],
  ] as const)("loads the deep model %s", async (_name, sdk, loads) => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url }, { lms: "tight", sdk });
      const { sessionId } = await openSession(agent, DEEP);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(agent.lmsCalls().filter((call) => /^(load|sdk) /.test(call))).toEqual(loads);
    } finally {
      await model.close();
    }
  });

  it.each([
    ["E4B", "gemma-4-e4b-it", "gemma-basic", 600],
    ["the deep model", QWEN, DEEP, 300],
  ])(
    "reloads %s when LM Studio loaded it with too little context",
    async (_name, id, mode, ttl) => {
      const model = await startFakeModel(["gemma-4-e4b-it", QWEN], {
        loadedContext: { [id]: 8192 },
      });
      try {
        await using agent = startAgent(
          { LOCAL_MODEL_URL: model.url },
          { lms: "fits", sdk: "takes", loaded: [id] },
        );
        const { sessionId } = await openSession(agent, mode);
        await agent.request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: "Hi" }],
        });
        // The fake keeps reporting the short copy, so only the first reload is checked.
        expect(
          agent
            .lmsCalls()
            .filter((call) => /^(unload|sdk) /.test(call))
            .slice(0, 2),
        ).toEqual([`unload ${id}`, `sdk ${id} ${ttl} ${settings(32768)}`]);
      } finally {
        await model.close();
      }
    },
  );

  it("reloads E4B before the next tool step when it was swapped for a short copy", async () => {
    const loadedContext = { "gemma-4-e4b-it": 32768 };
    const model = await startFakeModel(["gemma-4-e4b-it"], { loadedContext });
    try {
      await using agent = startAgent(
        { LOCAL_MODEL_URL: model.url },
        { lms: "fits", sdk: "takes", loaded: ["gemma-4-e4b-it"] },
      );
      const { sessionId } = await openSession(agent, AGENT_MODEL);
      await agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "SHRINK" }],
      });
      expect(agent.lmsCalls().filter((call) => /^(unload|sdk) /.test(call))).toEqual([
        "unload gemma-4-e4b-it",
        `sdk gemma-4-e4b-it 600 ${settings(32768)}`,
      ]);
      expect(messageText(agent.notifications)).toContain("Done with tools");
    } finally {
      await model.close();
    }
  });

  it("says what holds the memory when Qwen can't fit, and retries it on one tap", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      const asked: Array<string> = [];
      await using agent = startAgent(
        { LOCAL_MODEL_URL: model.url },
        {
          lms: "fits",
          freePercent: 40,
          elicit: (message, setFree) => {
            asked.push(message);
            setFree(71);
            return "retry";
          },
        },
      );
      const { sessionId } = await openSession(agent, DEEP, { canAsk: true });
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(asked).toEqual([
        `Deep (local) can't fit right now: memory would drop to 17% free (need 25%). Using the most memory: ${TOP_USERS}.`,
      ]);
      expect(model.requests.map((request) => request.model)).toEqual([QWEN]);
      expect(chips(agent.notifications)).toEqual([]);
    } finally {
      await model.close();
    }
  });

  it("answers with the reason, not another model, when Qwen can't fit and it can't ask", async () => {
    const model = await startFakeModel(["gemma-4-e4b-it", QWEN]);
    try {
      await using agent = startAgent({ LOCAL_MODEL_URL: model.url }, { freePercent: 10 });
      const { sessionId } = await openSession(agent, DEEP);
      await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hi" }] });
      expect(messageText(agent.notifications)).toContain(`${TOP_USERS}. Send "try again"`);
      expect(model.requests).toEqual([]);
    } finally {
      await model.close();
    }
  });

  it.each(["FULL400", "FULLSTREAM"])(
    "compacts and asks again when the context is full (%s)",
    async (marker) => {
      const model = await startFakeModel();
      try {
        await using agent = startAgent({ LOCAL_MODEL_URL: model.url });
        const { sessionId } = await openSession(agent, "gemma-basic");
        await agent.request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: `${"word ".repeat(2000)}${marker}` }],
        });
        const [first, second] = model.requests.map(
          (request) => JSON.stringify(request.messages).length,
        );
        expect(second).toBeLessThan(first! * 0.7);
        expect(messageText(agent.notifications)).not.toContain("exceeded");
      } finally {
        await model.close();
      }
    },
  );

  it("answers with a readable message when no local model server is running", async () => {
    const model = await startFakeModel();
    const url = model.url;
    await model.close();
    await using agent = startAgent({ LOCAL_MODEL_URL: url });
    await agent.request("initialize", { protocolVersion: 1 });
    const { result } = await agent.request("session/new", { cwd: "/tmp", mcpServers: [] });
    expect(result.models.availableModels).toHaveLength(3);
    const done = await agent.request("session/prompt", {
      sessionId: result.sessionId,
      prompt: [{ type: "text", text: "Hi" }],
    });
    expect(done.result).toEqual({ stopReason: "end_turn" });
    expect(messageText(agent.notifications)).toContain(`No local model server at ${url}`);
  });
});
