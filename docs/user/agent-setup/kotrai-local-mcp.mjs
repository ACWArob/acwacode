#!/usr/bin/env node
// Local model helper for big agents (Claude, Codex, Gemini): an MCP stdio server with local_ask and
// local_result. The local model reads the files or screenshot itself, so the calling agent only pays for a
// short answer. Two models, one loaded at a time: deep (Qwen 27B, the main one, kept loaded when it fits)
// and fast (Gemma, the fallback).
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const BASE = process.env.LOCAL_MODEL_URL ?? "http://localhost:1111/v1";
const LMS = `${NodeOS.homedir()}/.lmstudio/bin/lms`;
// LM Studio's REST listing (model "type") lives beside the OpenAI-compatible /v1 routes.
const ROOT = BASE.replace(/\/v1\/?$/, "");
const MODELS = {
  // chunk: ~9k tokens, leaves room for the task and answer in a 16k window
  fast: { context: 16384, chunk: 36000, timeout: 240000, extraTokens: 0, ttl: 600 },
  // chunk: ~3.5k tokens in an 8k window; extraTokens covers a <think> block before the answer
  deep: { context: 8192, chunk: 14000, timeout: 600000, extraTokens: 3000, ttl: 300 },
};
const FAST_ID = process.env.LOCAL_MODEL ?? "gemma-4-e4b-it";
// The 9B fits beside a browser on a 24 GB Mac; the 27B is used only when it is the one installed.
const DEEP_PATTERNS = [/gemma-4-12b/i, /qwen3\.5.*9b/i, /qwen3\.8.*27b/i];
// vm_stat free pages say nothing useful on macOS; memory_pressure's free percentage does.
const MIN_FREE_PERCENT = 25;
const REFUSAL_BACKOFF_MS = 5 * 60000;
const VISION_TTL_MS = 60000;
// Small, mechanical jobs where Gemma's speed wins and deep reasoning adds nothing.
const QUICK_KINDS = new Set(["extract", "classify", "summarize"]);
const QUICK_MAX_CHARS = 12000;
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
    "Hand a job to a free local model on this Mac whenever it would be faster or cheaper than doing it " +
    "yourself. It reads files and screenshots itself (pass paths), so you only pay for its short answer. Good at: " +
    "summarizing or searching long logs, files, transcripts, pages; reading screenshots; classifying, tagging, " +
    "extracting fields; rewrites and first drafts. Weak at: code changes, multi-step reasoning, security, final calls. " +
    "Give explicit instructions and the output format. Use wait:false to run it in the background and keep working, " +
    "then collect with local_result, in this turn or a later one. 'ESCALATE: ...' means do it yourself.\n" +
    "fast: Gemma 4 E4B, ~8s, good for quick reads.\n" +
    "deep: Qwen 3.8 27B, main model when it fits in memory, better reasoning, reads images when its vision file is installed. auto (default) prefers deep.",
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
      model: { type: "string", enum: ["fast", "deep", "auto"], description: "Default auto." },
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
    // Jobs logged before the model field existed all ran on Gemma.
    const key = `${j.model ?? "fast"}/${j.kind}`;
    const s = (stats[key] ??= { good: 0, bad: 0, escalated: 0, secs: 0, n: 0 });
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

const run = (cmd, args, timeout = 120000) =>
  new Promise((ok) =>
    NodeChildProcess.execFile(cmd, args, { timeout }, (err, stdout) =>
      ok(err ? "" : String(stdout)),
    ),
  );

const runFull = (cmd, args, timeout = 120000) =>
  new Promise((ok) =>
    NodeChildProcess.execFile(cmd, args, { timeout }, (err, stdout, stderr) =>
      ok({ ok: !err, output: `${stdout ?? ""}\n${stderr ?? ""}` }),
    ),
  );

/** `lms load <id> --estimate-only`: "Estimated Total Memory: 20.97 GiB", plus "will fail to load" when refused. */
export function parseLoadEstimate(out) {
  const total = /Estimated Total Memory:\s*([\d.]+)\s*GiB/i.exec(out)?.[1];
  return {
    fits: !/will fail to load/i.test(out),
    totalGiB: total === undefined ? undefined : Number(total),
  };
}

/** Free percentage from `memory_pressure`, or undefined when the line is missing. */
export function parseMemoryPressure(out) {
  const match = /System-wide memory free percentage:\s*(\d+)%/.exec(out);
  return match ? Number(match[1]) : undefined;
}

/** GiB held by loaded models in `lms ps` output other than `keep` (they get unloaded first). */
export function loadedGiBExcept(psOutput, keep) {
  let total = 0;
  for (const line of String(psOutput).split("\n")) {
    const id = line.trim().split(/\s+/)[0];
    const size = /\s(\d+(?:\.\d+)?)\s*GB\b/.exec(line);
    if (!id || id === keep || !size || /embed/i.test(id)) continue;
    total += (Number(size[1]) * 1e9) / 2 ** 30;
  }
  return total;
}

export const loadRefused = (out) => /insufficient system resources/i.test(out);

/** estimate: { ok, output } of the estimate run; freePercent: undefined when memory_pressure was unreadable. */
export function judgeDeepFit({
  estimate,
  freePercent,
  refusedAt,
  reclaimGiB = 0,
  now = Date.now(),
  totalGiB = Number(process.env.LOCAL_TOTAL_GIB) || NodeOS.totalmem() / 2 ** 30,
}) {
  if (refusedAt !== undefined && now - refusedAt < REFUSAL_BACKOFF_MS)
    return { ok: false, reason: "LM Studio refused to load it in the last 5 min" };
  if (estimate) {
    const { fits, totalGiB } = parseLoadEstimate(estimate.output);
    const need = totalGiB === undefined ? "" : ` (needs ~${totalGiB} GiB)`;
    if (!fits) return { ok: false, reason: `LM Studio estimates it won't fit${need}` };
    if (!estimate.ok) return { ok: false, reason: "LM Studio's memory estimate failed" };
  }
  if (freePercent === undefined) return { ok: true, reason: "" };
  // Free memory after the load, not before it: 64% free still crashed the Mac under a 15 GiB model.
  const needGiB = estimate === undefined ? undefined : parseLoadEstimate(estimate.output).totalGiB;
  // The other local model is unloaded before this one loads, so its memory counts as free.
  const after = Math.round(freePercent + ((reclaimGiB - (needGiB ?? 0)) / totalGiB) * 100);
  if (after < MIN_FREE_PERCENT)
    return {
      ok: false,
      reason: `memory would drop to ${after}% free (need ${MIN_FREE_PERCENT}%); close apps or use the fast model`,
    };
  return { ok: true, reason: "" };
}

/** True when LM Studio's /api/v0/models lists `id` with type "vlm" (accepts images). */
export const isVisionModel = (listing, id) =>
  (listing?.data ?? []).some((entry) => entry?.id === id && entry?.type === "vlm");

export function pickDeepId(lmsLs, modelIds = []) {
  if (process.env.LOCAL_DEEP_MODEL) return process.env.LOCAL_DEEP_MODEL;
  const candidates = [...lmsLs.split(/\s+/), ...modelIds];
  return (
    DEEP_PATTERNS.map((pattern) => candidates.find((id) => pattern.test(id))).find(
      (id) => id !== undefined,
    ) ?? null
  );
}

// Pure routing. Deep is the main model; `fit` is the memory verdict, needed only when deep is not loaded:
// without it, a deep pick comes back with check: true so the caller can measure and ask again.
export function chooseModel({
  kind,
  image,
  model = "auto",
  inputChars = 0,
  deepId,
  deepLoaded = false,
  deepVision = false,
  fit,
}) {
  const fast = (note) => ({ key: "fast", note });
  if (!deepId) return fast(model === "deep" ? "deep model not installed" : "");
  if ((image || kind === "vision") && !deepVision)
    return fast(model === "deep" ? "deep model has no vision file, image ran on fast" : "");
  if (model === "fast") return fast("");
  // Already loaded: even small jobs stay on deep, since a swap costs more than the job.
  if (deepLoaded) return { key: "deep", note: "" };
  if (model === "auto" && QUICK_KINDS.has(kind) && inputChars <= QUICK_MAX_CHARS) return fast("");
  if (fit === undefined) return { key: "deep", note: "", check: true };
  return fit.ok ? { key: "deep", note: "" } : fast(`deep skipped: ${fit.reason}`);
}

/** Deep replies that ran out of tokens mid-thought: an unclosed <think>, or nothing at all. */
export const unfinishedThinking = (raw) =>
  raw.trim() === "" || (raw.includes("<think>") && !raw.includes("</think>"));

export const withNoThink = (content) =>
  typeof content === "string"
    ? `${content}\n\n/no_think`
    : content.map((part) =>
        part.type === "text" ? { ...part, text: `${part.text}\n\n/no_think` } : part,
      );

export const stripThinking = (out) =>
  out.includes("</think>") ? out.slice(out.lastIndexOf("</think>") + 8).trim() : out.trim();

let deepIdCache = null; // only a hit is cached, so a finished download is noticed on the next job

async function findDeepId() {
  if (deepIdCache) return deepIdCache;
  const ids = await fetch(`${BASE}/models`)
    .then((r) => r.json())
    .then(
      (b) => (b.data ?? []).map((m) => m.id),
      () => [],
    );
  deepIdCache = pickDeepId(await run(LMS, ["ls"]), ids);
  return deepIdCache;
}

let deepRefusedAt; // when LM Studio last refused a real deep load for lack of memory
let visionCache = null; // { id, at, vision }

async function deepIsVision(deepId) {
  if (visionCache?.id === deepId && Date.now() - visionCache.at < VISION_TTL_MS)
    return visionCache.vision;
  const vision = await fetch(`${ROOT}/api/v0/models`, { signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null))
    .then(
      (listing) => isVisionModel(listing, deepId),
      () => false,
    );
  visionCache = { id: deepId, at: Date.now(), vision };
  return vision;
}

async function checkDeepFit(deepId) {
  const refused = judgeDeepFit({ refusedAt: deepRefusedAt });
  if (!refused.ok) return refused;
  const [estimate, pressure, ps] = await Promise.all([
    runFull(
      LMS,
      ["load", deepId, "--context-length", String(MODELS.deep.context), "--estimate-only"],
      30000,
    ),
    runFull("memory_pressure", [], 10000),
    run(LMS, ["ps"]),
  ]);
  return judgeDeepFit({
    estimate,
    freePercent: pressure.ok ? parseMemoryPressure(pressure.output) : undefined,
    reclaimGiB: loadedGiBExcept(ps, deepId),
  });
}

class LoadRefusedError extends Error {}

async function ensureServer() {
  const up = await fetch(`${BASE}/models`).then(
    (r) => r.ok,
    () => false,
  );
  if (!up) await run(LMS, ["server", "start"]);
}

// Never both loaded: the other model is unloaded before this one loads.
async function ensureModel(target, other) {
  const ps = await run(LMS, ["ps"]);
  if (ps.includes(target.id)) return;
  if (other && ps.includes(other)) await run(LMS, ["unload", other]);
  const loaded = await runFull(
    LMS,
    [
      "load",
      target.id,
      "--context-length",
      String(target.context),
      "--ttl",
      String(target.ttl),
      "-y",
    ],
    300000,
  );
  if (loadRefused(loaded.output)) throw new LoadRefusedError("insufficient system resources");
}

// Running totals, sliced per job, so the weekly usage report counts local tokens too.
const tokens = { input: 0, output: 0 };

async function complete(cfg, content, maxWords, extraTokens, thinking = true) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: cfg.id,
      temperature: 0.2,
      max_tokens: Math.max(256, Math.round(maxWords * 2)) + extraTokens,
      // "/no_think" alone is ignored by some Qwen builds; LM Studio honours this field.
      ...(thinking ? {} : { reasoning_effort: "none" }),
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content },
      ],
    }),
    signal: AbortSignal.timeout(cfg.timeout),
  });
  if (!res.ok)
    throw new Error(`local model returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  tokens.input += body.usage?.prompt_tokens ?? 0;
  tokens.output += body.usage?.completion_tokens ?? 0;
  return String(body.choices[0].message.content ?? "");
}

// A deep reply still thinking when tokens ran out gets one retry with thinking switched off.
async function chat(cfg, content, maxWords) {
  const raw = await complete(cfg, content, maxWords, cfg.extraTokens);
  if (cfg.key !== "deep" || !unfinishedThinking(raw)) return stripThinking(raw);
  return stripThinking(await complete(cfg, withNoThink(content), maxWords, 0, false));
}

async function readFiles(files) {
  let text = "";
  for (const file of files)
    text += `\n\n===== ${file} =====\n${await NodeFSP.readFile(NodePath.resolve(file), "utf8")}`;
  if (text.length > MAX_INPUT_CHARS)
    throw new Error(`files total ${text.length} chars; split the job (max ${MAX_INPUT_CHARS}).`);
  return text;
}

async function localAsk(cfg, { task, image, max_words: maxWords = 150 }, text) {
  const limit = `\n\nAnswer in at most ${maxWords} words.`;
  if (image) {
    const ext = NodePath.extname(image).slice(1).toLowerCase().replace("jpg", "jpeg");
    const data = (await NodeFSP.readFile(NodePath.resolve(image))).toString("base64");
    return chat(
      cfg,
      [
        { type: "text", text: task + limit },
        { type: "image_url", image_url: { url: `data:image/${ext};base64,${data}` } },
      ],
      maxWords,
    );
  }
  if (text.length <= cfg.chunk)
    return chat(cfg, `${task}${limit}${text ? `\n\nContent:${text}` : ""}`, maxWords);
  const notes = [];
  for (let i = 0; i < text.length; i += cfg.chunk) {
    const part = text.slice(i, i + cfg.chunk);
    notes.push(
      await chat(
        cfg,
        `Task: ${task}\nThis is part ${notes.length + 1} of a longer input. Note only what is relevant to the task, max 80 words, or reply NONE.\n\n${part}`,
        80,
      ),
    );
  }
  return chat(
    cfg,
    `${task}${limit}\n\nNotes taken from each part of the input, in order:\n${notes.map((n, i) => `Part ${i + 1}: ${n}`).join("\n")}`,
    maxWords,
  );
}

// Picks the model, loads it (unloading the other), and runs the job. A failed deep run retries on fast.
async function routeAndAsk(args, job) {
  const text = args.image ? "" : await readFiles(args.files ?? []);
  await ensureServer();
  const deepId = await findDeepId();
  const ps = await run(LMS, ["ps"]);
  const wantsImage = Boolean(args.image) || args.kind === "vision";
  const facts = {
    kind: args.kind,
    image: args.image,
    model: args.model,
    inputChars: text.length,
    deepId,
    deepLoaded: Boolean(deepId) && ps.includes(deepId),
    deepVision: Boolean(deepId) && wantsImage && (await deepIsVision(deepId)),
  };
  let choice = chooseModel(facts);
  if (choice.check) choice = chooseModel({ ...facts, fit: await checkDeepFit(deepId) });
  const fast = { ...MODELS.fast, key: "fast", id: FAST_ID };
  job.note = choice.note;
  if (choice.key === "deep") {
    const deep = { ...MODELS.deep, key: "deep", id: deepId };
    job.model = "deep";
    job.modelId = deepId;
    try {
      await ensureModel(deep, FAST_ID);
      return await localAsk(deep, args, text);
    } catch (err) {
      if (err instanceof LoadRefusedError) {
        deepRefusedAt = Date.now();
        job.note = "LM Studio refused deep (insufficient system resources), ran on fast";
      } else job.note = `deep failed (${err.message}), ran on fast`;
    }
  }
  job.model = "fast";
  job.modelId = FAST_ID;
  await ensureModel(fast, deepId);
  return localAsk(fast, args, text);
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
      job.answer = await routeAndAsk(args, job);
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
      model: job.model ?? "fast",
      model_id: job.modelId,
      ...(job.note ? { route_note: job.note } : {}),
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
  `[local ${job.model ?? "fast"} ${job.modelId ?? FAST_ID}${job.note ? ` (${job.note})` : ""}, job ${jobId}, ${job.secs}s]\n${job.answer}\n\n(Rate it: local_result job_id=${jobId} verdict=good|bad)`;

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return send({
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "local-gemma", version: "1.3.0" },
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

// Exports exist for tests; the server only starts when run directly (symlinked ~/bin installs included).
const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === NodeURL.pathToFileURL(NodeFS.realpathSync(process.argv[1])).href;

if (isMain) {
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
}
