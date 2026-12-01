#!/usr/bin/env node
// Local Gemma helper for big agents (Claude, Codex, Gemini): an MCP stdio server with one tool,
// local_ask. Gemma reads the files or screenshot itself, so the calling agent only pays for a short answer.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const BASE = process.env.LOCAL_MODEL_URL ?? "http://localhost:1111/v1";
const MODEL = process.env.LOCAL_MODEL ?? "gemma-4-e4b-it";
const LMS = `${NodeOS.homedir()}/.lmstudio/bin/lms`;
const CONTEXT = 16384;
const CHUNK_CHARS = 36000; // ~9k tokens, leaves room for the task and answer in a 16k window
const MAX_INPUT_CHARS = 400000;
const LOG_DIR = `${NodeOS.homedir()}/.kotrai-local`;
const LOG = `${LOG_DIR}/jobs.jsonl`;
const RESULTS_DIR = `${LOG_DIR}/results`;
const KINDS = ["summarize", "search", "extract", "classify", "vision", "draft", "rewrite", "other"];

const SYSTEM = `You are a small local model helping a bigger AI agent save credits.
Do exactly the task you are given. Base it on the content provided; general knowledge is fine for simple,
well-known fixes. When listing lines, names or values, copy them exactly as written. Be brief and concrete.
If the task needs deep multi-step reasoning, writing or changing code, security analysis,
facts you are not given, or you are unsure, reply with exactly one line: ESCALATE: <short reason>.`;

const ASK = {
  name: "local_ask",
  description:
    "Hand a job to a free local model (Gemma 4 E4B on this Mac) whenever it would be faster or cheaper than doing it " +
    "yourself. It reads files and screenshots itself (pass paths), so you only pay for its short answer. Good at: " +
    "summarizing or searching long logs, files, transcripts, pages; reading screenshots; classifying, tagging, " +
    "extracting fields; rewrites and first drafts. Weak at: code changes, multi-step reasoning, security, final calls. " +
    "Give explicit instructions and the output format. Use wait:false to run it in the background and keep working, " +
    "then collect with local_result, in this turn or a later one. 'ESCALATE: ...' means do it yourself.",
  inputSchema: {
    type: "object",
    properties: {
      task: { type: "string", description: "Explicit instruction, including the output format." },
      kind: { type: "string", enum: KINDS, description: "Job type, used for the track record." },
      files: {
        type: "array",
        items: { type: "string" },
        description: "Absolute paths of text files for it to read.",
      },
      image: { type: "string", description: "Absolute path of a PNG/JPEG screenshot." },
      max_words: { type: "number", description: "Answer length cap. Default 150." },
      wait: {
        type: "boolean",
        description: "Default true. false: return a job id at once; collect with local_result.",
      },
    },
    required: ["task", "kind"],
  },
};

const RESULT = {
  name: "local_result",
  description:
    "Get a background local_ask job's answer, and rate any finished job (verdict good/bad) once you've checked it. " +
    "Ratings build the track record shown in local_ask, so rate honestly.",
  inputSchema: {
    type: "object",
    properties: {
      job_id: { type: "string" },
      verdict: {
        type: "string",
        enum: ["good", "bad"],
        description: "Your judgment of the answer, once checked.",
      },
      note: { type: "string", description: "Optional: what was wrong or right, in a few words." },
    },
    required: ["job_id"],
  },
};

async function trackRecord() {
  const lines = await NodeFSP.readFile(LOG, "utf8").then(
    (t) =>
      t
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    () => [],
  );
  const jobs = new Map();
  for (const l of lines) jobs.set(l.id, { ...jobs.get(l.id), ...l });
  const stats = {};
  for (const j of jobs.values()) {
    if (!j.kind) continue;
    const s = (stats[j.kind] ??= { good: 0, bad: 0, escalated: 0, secs: 0, n: 0 });
    s.n++;
    s.secs += j.secs ?? 0;
    if (j.escalated) s.escalated++;
    if (j.verdict === "good") s.good++;
    if (j.verdict === "bad") s.bad++;
  }
  const parts = Object.entries(stats).map(([k, s]) => {
    const rated = s.good + s.bad;
    const avoid = rated >= 3 && s.bad > s.good ? ", AVOID" : "";
    return `${k}: ${s.good}/${rated} good, ${s.escalated} escalated, ~${Math.round(s.secs / s.n)}s${avoid}`;
  });
  return parts.length ? ` Track record on this Mac: ${parts.join("; ")}.` : "";
}

const log = (entry) =>
  NodeFSP.mkdir(LOG_DIR, { recursive: true }).then(() =>
    NodeFSP.appendFile(LOG, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`),
  );

const run = (cmd, args) =>
  new Promise((ok) =>
    NodeChildProcess.execFile(cmd, args, { timeout: 120000 }, (err, stdout) =>
      ok(err ? "" : String(stdout)),
    ),
  );

async function ensureModel() {
  const up = await fetch(`${BASE}/models`).then(
    (r) => r.ok,
    () => false,
  );
  if (!up) await run(LMS, ["server", "start"]);
  if (!(await run(LMS, ["ps"])).includes(MODEL)) {
    await run(LMS, ["load", MODEL, "--context-length", String(CONTEXT), "--ttl", "600", "-y"]);
  }
}

// Running totals, sliced per job, so the weekly usage report counts local tokens too.
const tokens = { input: 0, output: 0 };

async function chat(content, maxWords) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      max_tokens: Math.max(256, Math.round(maxWords * 2)),
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content },
      ],
    }),
    signal: AbortSignal.timeout(240000),
  });
  if (!res.ok)
    throw new Error(`local model returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  tokens.input += body.usage?.prompt_tokens ?? 0;
  tokens.output += body.usage?.completion_tokens ?? 0;
  return body.choices[0].message.content.trim();
}

async function localAsk({ task, files = [], image, max_words: maxWords = 150 }) {
  await ensureModel();
  const limit = `\n\nAnswer in at most ${maxWords} words.`;
  if (image) {
    const ext = NodePath.extname(image).slice(1).toLowerCase().replace("jpg", "jpeg");
    const data = (await NodeFSP.readFile(NodePath.resolve(image))).toString("base64");
    return chat(
      [
        { type: "text", text: task + limit },
        { type: "image_url", image_url: { url: `data:image/${ext};base64,${data}` } },
      ],
      maxWords,
    );
  }
  let text = "";
  for (const file of files)
    text += `\n\n===== ${file} =====\n${await NodeFSP.readFile(NodePath.resolve(file), "utf8")}`;
  if (text.length > MAX_INPUT_CHARS)
    throw new Error(`files total ${text.length} chars; split the job (max ${MAX_INPUT_CHARS}).`);
  if (text.length <= CHUNK_CHARS)
    return chat(`${task}${limit}${text ? `\n\nContent:${text}` : ""}`, maxWords);
  const notes = [];
  for (let i = 0; i < text.length; i += CHUNK_CHARS) {
    const part = text.slice(i, i + CHUNK_CHARS);
    notes.push(
      await chat(
        `Task: ${task}\nThis is part ${notes.length + 1} of a longer input. Note only what is relevant to the task, max 80 words, or reply NONE.\n\n${part}`,
        80,
      ),
    );
  }
  return chat(
    `${task}${limit}\n\nNotes taken from each part of the input, in order:\n${notes.map((n, i) => `Part ${i + 1}: ${n}`).join("\n")}`,
    maxWords,
  );
}

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
const text = (id, body, isError = false) =>
  send({
    id,
    result: { ...(isError ? { isError } : {}), content: [{ type: "text", text: body }] },
  });

const jobs = new Map(); // job id -> { status: "running" | "done" | "failed", answer }
let queue = Promise.resolve(); // one model job at a time per server: no racing loads on a 24 GB Mac

function startJob(args) {
  const jobId = NodeCrypto.randomUUID().slice(0, 8);
  const job = { status: "running", answer: "" };
  jobs.set(jobId, job);
  const chars = (args.files ?? []).length;
  queue = queue.then(async () => {
    const started = Date.now();
    const before = { ...tokens };
    try {
      job.answer = await localAsk(args);
      job.status = "done";
    } catch (err) {
      job.answer = `Local model unavailable (${err.message}). Do the job yourself.`;
      job.status = "failed";
    }
    job.secs = Math.round((Date.now() - started) / 1000);
    // Kept on disk so a later turn, served by a new process, can still collect the answer.
    await NodeFSP.mkdir(RESULTS_DIR, { recursive: true })
      .then(() => NodeFSP.writeFile(`${RESULTS_DIR}/${jobId}.json`, JSON.stringify(job)))
      .catch(() => {});
    await log({
      id: jobId,
      kind: args.kind ?? "other",
      task: String(args.task).slice(0, 200),
      files: chars,
      image: Boolean(args.image),
      secs: job.secs,
      status: job.status,
      escalated: job.answer.startsWith("ESCALATE"),
      input_tokens: tokens.input - before.input,
      output_tokens: tokens.output - before.output,
    }).catch(() => {});
  });
  return { jobId, job, done: queue };
}

const format = (jobId, job) =>
  `[local ${MODEL}, job ${jobId}, ${job.secs}s]\n${job.answer}\n\n(Rate it: local_result job_id=${jobId} verdict=good|bad)`;

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return send({
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "local-gemma", version: "1.1.0" },
      },
    });
  }
  if (method === "tools/list") {
    return send({
      id,
      result: { tools: [{ ...ASK, description: ASK.description + (await trackRecord()) }, RESULT] },
    });
  }
  if (method === "tools/call" && params?.name === "local_ask") {
    const args = params.arguments ?? {};
    const { jobId, job, done } = startJob(args);
    if (args.wait === false)
      return text(id, `Started local job ${jobId}. Keep working; collect it with local_result.`);
    await done;
    return text(id, format(jobId, job), job.status === "failed");
  }
  if (method === "tools/call" && params?.name === "local_result") {
    const { job_id: jobId, verdict, note } = params.arguments ?? {};
    if (verdict)
      await log({
        id: jobId,
        verdict,
        ...(note ? { note: String(note).slice(0, 200) } : {}),
      }).catch(() => {});
    const job =
      jobs.get(jobId) ??
      (/^[0-9a-f]{8}$/.test(String(jobId))
        ? await NodeFSP.readFile(`${RESULTS_DIR}/${jobId}.json`, "utf8").then(
            JSON.parse,
            () => undefined,
          )
        : undefined);
    if (!job)
      return text(
        id,
        verdict
          ? `Rated ${jobId} ${verdict}.`
          : `No finished job ${jobId}. It may still be running in another session or was lost; do it yourself.`,
        !verdict,
      );
    if (job.status === "running")
      return text(id, `Job ${jobId} is still running. Do other work and check again.`);
    return text(
      id,
      verdict ? `Rated ${jobId} ${verdict}. Thanks.` : format(jobId, job),
      job.status === "failed",
    );
  }
  if (method === "ping") return send({ id, result: {} });
  if (id !== undefined) send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) handle(JSON.parse(line)).catch(() => {});
  }
});
