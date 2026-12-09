// @effect-diagnostics nodeBuiltinImport:off -- Drives the helper as a real stdio subprocess against a fake model server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const FAST = "gemma-4-e4b-it";
const DEEP = "gemma-4-12b-it";

interface ModelRequest {
  readonly model: string;
  readonly max_tokens: number;
  readonly reasoning_effort?: string;
}

/** Answers each completion with the next of `replies`; "" stands for a reply spent on thinking. */
async function startFakeModel(replies: ReadonlyArray<string>) {
  const requests: Array<ModelRequest> = [];
  const server = NodeHttp.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url === "/v1/models")
        return res.end(JSON.stringify({ data: [{ id: FAST }, { id: DEEP }] }));
      if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
      const content = replies[requests.length] ?? "";
      requests.push(JSON.parse(body) as ModelRequest);
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    [Symbol.asyncDispose]: () => new Promise<void>((done) => server.close(() => done())),
  };
}

/** One local_ask against the helper, installed side by side in a throwaway home without `lms`. */
async function ask(url: string, freePercent: number, args: Record<string, unknown>) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-mcp-"));
  for (const source of [
    "../docs/user/agent-setup/kotrai-local-mcp.mjs",
    "./local-chat-acp.mjs",
    "./local-repo-map.mjs",
  ])
    NodeFS.copyFileSync(
      NodeURL.fileURLToPath(new URL(source, import.meta.url)),
      NodePath.join(home, NodePath.basename(source)),
    );
  NodeFS.writeFileSync(
    NodePath.join(home, "memory_pressure"),
    `#!/bin/sh\necho "System-wide memory free percentage: ${freePercent}%"\n`,
    { mode: 0o755 },
  );
  const child = NodeChildProcess.spawn(process.execPath, [`${home}/kotrai-local-mcp.mjs`], {
    env: {
      HOME: home,
      PATH: `${home}:/usr/bin:/bin`,
      LOCAL_MODEL_URL: url,
      LOCAL_MODEL: FAST,
      LOCAL_DEEP_MODEL: DEEP,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const lines = NodeReadline.createInterface({ input: child.stdout });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "local_ask", arguments: args } })}\n`,
    );
    for await (const line of lines) {
      const { result } = JSON.parse(line);
      return { text: String(result.content[0].text), isError: result.isError === true };
    }
    throw new Error("the helper exited without answering");
  } finally {
    child.kill();
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}

const job = { task: "Label this: app crashes on save", kind: "classify" };

describe("local_ask", () => {
  it("asks without thinking and retries an empty reply once, on deep when it fits", async () => {
    await using model = await startFakeModel(["", "bug"]);
    const answer = await ask(model.url, 90, job);
    expect(answer.text).toContain("\nbug\n");
    expect(
      model.requests.map((request) => [
        request.model,
        request.reasoning_effort,
        request.max_tokens,
      ]),
    ).toEqual([
      [FAST, "none", 1024],
      [DEEP, "none", 1024],
    ]);
  });

  it("fails instead of returning blank when the retry is empty too", async () => {
    await using model = await startFakeModel(["<think>still going", ""]);
    const answer = await ask(model.url, 10, job);
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Do the job yourself");
    expect(model.requests.map((request) => request.model)).toEqual([FAST, FAST]);
  });

  it("keeps the other notes when one part of a long input comes back blank", async () => {
    const file = NodePath.join(NodeOS.tmpdir(), `local-mcp-long-${process.pid}.log`);
    NodeFS.writeFileSync(file, "x".repeat(50_000));
    try {
      await using model = await startFakeModel(["", "line 9 failed", "bug"]);
      const answer = await ask(model.url, 10, { ...job, model: "fast", files: [file] });
      expect(answer.text).toContain("\nbug\n");
      expect(model.requests).toHaveLength(3);
    } finally {
      NodeFS.rmSync(file, { force: true });
    }
  });

  it("answers on fast and says why when deep was asked for and cannot fit", async () => {
    await using model = await startFakeModel(["bug"]);
    const answer = await ask(model.url, 10, { ...job, model: "deep" });
    expect(answer.text).toContain("deep skipped: ");
    expect(answer.text).toContain("10% free");
    expect(answer.text).toContain("\nbug\n");
    expect(model.requests.map((request) => request.model)).toEqual([FAST]);
  });
});
