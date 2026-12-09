#!/usr/bin/env node
// Local model helper for big agents (Claude, Codex, Gemini): an MCP stdio server with local_ask and
// local_result. The local model reads the files or screenshot itself, so the calling agent only pays for a
// short answer. Two models, one loaded at a time: deep (the larger one, used when it fits) and fast.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
// One swap routine for both local helpers; install the two files side by side.
import {
  cantFitMessage,
  deepIdle,
  ensureModel,
  holdDeep,
  sharedDeepModel,
  swapToDeep,
  withDeepLease,
} from "./local-chat-acp.mjs";

const BASE = process.env.LOCAL_MODEL_URL ?? "http://localhost:1111/v1";
const LMS = `${NodeOS.homedir()}/.lmstudio/bin/lms`;
// LM Studio's REST listing (model "type") lives beside the OpenAI-compatible /v1 routes.
const ROOT = BASE.replace(/\/v1\/?$/, "");
const MODELS = {
  // chunk: ~9k tokens, leaves room for the task and answer in a 16k window
  fast: { context: 16384, chunk: 36000, timeout: 240000, maxTokens: 4096, ttl: 600 },
  // chunk: dense PDF text runs ~0.75 tokens a char, so 8000 chars still fits an 8k window
  deep: { context: 8192, chunk: 8000, timeout: 600000, maxTokens: 1500, ttl: 300 },
};
const FAST_ID = process.env.LOCAL_MODEL ?? "gemma-4-e4b-it";
// The 9B fits beside a browser on a 24 GB Mac; the 27B is used only when it is the one installed.
const DEEP_PATTERNS = [/gemma-4-12b/i, /qwen3\.5.*9b/i, /qwen3\.8.*27b/i];
const VISION_TTL_MS = 60000;
// Small, mechanical jobs where Gemma's speed wins and deep reasoning adds nothing.
const QUICK_KINDS = new Set(["extract", "classify", "summarize"]);
const QUICK_MAX_CHARS = 12000;
// The fast model fails when handed a full task with background and reasons, so it only gets short,
// directed instructions. A longer free-form task goes to deep, or back to the caller.
const FAST_TASK_MAX = 300;
const MAX_INPUT_CHARS = 400000;
const LOG_DIR = `${NodeOS.homedir()}/.kotrai-local`;
const LOG = `${LOG_DIR}/jobs.jsonl`;
const RESULTS_DIR = `${LOG_DIR}/results`;
// Ratings from before this version were mostly blank replies, so the track record starts over.
const LOG_VERSION = 2;
const KINDS = ["summarize", "search", "extract", "classify", "vision", "draft", "rewrite", "other"];

const SYSTEM = `You are a small local model helping a bigger AI agent save credits.
Answer only. Start with the answer itself: no preamble, no restating the task, no reasoning, no closing remarks.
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
    "then collect with local_result, in this turn or a later one. 'ESCALATE: ...' means do it yourself. " +
    "By default, before reading a test, build or CI log over about 200 lines yourself, pass its path here " +
    "(kind summarize) and ask what failed, with file:line copied exactly.\n" +
    "fast: Gemma 4 E4B, seconds, good for quick reads and screenshots, but only for one short directed " +
    "instruction at a time with just the snippet it needs, no background or why. For fast, pass `steps` " +
    "instead of a long task: [{instruction:'Extract every commit hash.', file:'/abs/log.txt'}, " +
    "{instruction:'Label this A, B or C.', from_step:1}]. A task over 300 characters runs on deep, or comes back ESCALATE.\n" +
    "deep: the larger model, better reasoning, used when it fits in memory. auto (default) prefers it for big jobs.",
  inputSchema: {
    type: "object",
    properties: {
      task: {
        type: "string",
        description: "Explicit instruction, including the output format. Not needed with steps.",
      },
      steps: {
        type: "array",
        description:
          "Tiny directed instructions, each run separately on the fast model with only its own snippet. Answers come back numbered.",
        items: {
          type: "object",
          properties: {
            instruction: {
              type: "string",
              description: "One short instruction, under 300 characters.",
            },
            text: { type: "string", description: "The snippet it needs." },
            file: {
              type: "string",
              description: "Absolute path of a text file to read as the snippet.",
            },
            from_step: {
              type: "number",
              description: "Use that earlier step's answer (1-based) as the snippet.",
            },
            max_words: { type: "number", description: "Answer length cap. Default 100." },
          },
          required: ["instruction"],
        },
      },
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
    required: ["kind"],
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
    if (!j.kind || j.v !== LOG_VERSION) continue;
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

/** The answer without thinking, including a leading <think> left open when tokens ran out. */
export const stripThinking = (out) =>
  out
    .slice(out.includes("</think>") ? out.lastIndexOf("</think>") + 8 : 0)
    .replace(/^\s*<think>[\s\S]*$/, "")
    .trim();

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

async function ensureServer() {
  const up = await fetch(`${BASE}/models`).then(
    (r) => r.ok,
    () => false,
  );
  if (!up) await run(LMS, ["server", "start"]);
}

// Running totals, sliced per job, so the weekly usage report counts local tokens too.
const tokens = { input: 0, output: 0 };

const STEP_SYSTEM = "Do exactly the instruction. Output only the result, nothing else.";

async function complete(cfg, content, maxWords, system = SYSTEM) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: cfg.id,
      temperature: 0.2,
      max_tokens: Math.min(cfg.maxTokens, Math.max(1024, Math.round(maxWords * 4))),
      // Thinking spends the whole cap before the answer starts, leaving a blank reply.
      reasoning_effort: "none",
      messages: [
        { role: "system", content: system },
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

class EmptyReply extends Error {}

async function chat(cfg, content, maxWords, system) {
  const answer = stripThinking(await complete(cfg, content, maxWords, system));
  if (!answer) throw new EmptyReply(`${cfg.key} replied empty or only with thinking`);
  return answer;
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
  let blank = 0;
  for (let i = 0; i < text.length; i += cfg.chunk) {
    const part = text.slice(i, i + cfg.chunk);
    notes.push(
      await chat(
        cfg,
        `Task: ${task}\nThis is part ${notes.length + 1} of a longer input. Note only what is relevant to the task, max 80 words, or reply NONE.\n\n${part}`,
        80,
      ).catch((err) => {
        if (!(err instanceof EmptyReply)) throw err;
        blank += 1;
        return "NONE";
      }),
    );
  }
  // Nothing but blanks: answering from those notes would be invention.
  if (blank === notes.length) throw new EmptyReply(`${cfg.key} replied empty on every part`);
  return chat(
    cfg,
    `${task}${limit}\n\nNotes taken from each part of the input, in order:\n${notes.map((n, i) => `Part ${i + 1}: ${n}`).join("\n")}`,
    maxWords,
  );
}

/** One step: a single short instruction and only its snippet; a long snippet is read in parts. */
async function askStep(cfg, { instruction, max_words: maxWords = 100 }, snippet) {
  const ask = async (content) => {
    for (let attempt = 0; ; attempt += 1)
      try {
        return await chat(cfg, content, maxWords, STEP_SYSTEM);
      } catch (err) {
        if (!(err instanceof EmptyReply)) throw err;
        if (attempt === 1) return "(no answer)";
      }
  };
  if (snippet.length <= cfg.chunk)
    return ask(snippet ? `${instruction}\n\nText:\n${snippet}` : instruction);
  const found = [];
  for (let i = 0; i < snippet.length; i += cfg.chunk) {
    const part = await ask(
      `${instruction}\nIf this part has nothing for that, reply NONE.\n\nText:\n${snippet.slice(i, i + cfg.chunk)}`,
    );
    if (part !== "NONE" && part !== "(no answer)") found.push(part);
  }
  return found.join("\n") || "NONE";
}

async function runSteps(steps, job) {
  steps.forEach((step, i) => {
    if (typeof step?.instruction !== "string" || step.instruction.length > FAST_TASK_MAX)
      throw new Error(`step ${i + 1} needs an instruction under ${FAST_TASK_MAX} characters`);
    if (step.from_step !== undefined && !(step.from_step >= 1 && step.from_step <= i))
      throw new Error(`step ${i + 1}: from_step must name an earlier step`);
  });
  await ensureServer();
  const id = await ensureModel(FAST_ID);
  const cfg =
    id === FAST_ID ? { ...MODELS.fast, key: "fast", id } : { ...MODELS.deep, key: "deep", id };
  job.model = cfg.key;
  job.modelId = id;
  const answers = [];
  await holdDeep(id, async () => {
    for (const step of steps) {
      const snippet =
        step.from_step !== undefined
          ? answers[step.from_step - 1]
          : step.file
            ? await NodeFSP.readFile(NodePath.resolve(step.file), "utf8")
            : (step.text ?? "");
      answers.push(await askStep(cfg, step, snippet));
    }
  });
  return answers.map((answer, i) => `${i + 1}. ${answer}`).join("\n");
}

// Picks the model, swaps to it if needed, and runs the job. A failed or blank run is retried once.
async function routeAndAsk(args, job) {
  if (args.steps?.length) return runSteps(args.steps, job);
  if (typeof args.task !== "string" || !args.task)
    throw new Error("give a task, or steps with one short instruction each");
  const longTask = args.task.length > FAST_TASK_MAX;
  const text = args.image ? "" : await readFiles(args.files ?? []);
  await ensureServer();
  const deepId = await findDeepId();
  const wantsImage = Boolean(args.image) || args.kind === "vision";
  // While deep work is recent even small jobs stay there: the two models are never both loaded.
  const shared = deepId ? await sharedDeepModel({ image: wantsImage }) : undefined;
  const loaded = Boolean(deepId) && (await run(LMS, ["ps"])).includes(deepId);
  const small = QUICK_KINDS.has(args.kind) && text.length <= QUICK_MAX_CHARS;
  const wantsDeep = args.model === "deep" || (args.model !== "fast" && !small);
  let choice = shared
    ? { key: "deep", note: "" }
    : chooseModel({
        kind: args.kind,
        image: args.image,
        model: longTask ? "deep" : args.model,
        inputChars: text.length,
        deepId,
        deepLoaded: loaded && !deepIdle(),
        deepVision: Boolean(deepId) && wantsImage && (await deepIsVision(deepId)),
      });
  if (choice.key === "deep" && !shared) {
    // small: this helper's chunks are sized for deep's shortest context, which fits more often.
    const swap = await swapToDeep(deepId, { retry: args.model === "deep", small: true });
    if (!swap.ok) choice = { key: "fast", note: `deep skipped: ${cantFitMessage(swap)}` };
  }
  if (longTask && choice.key === "fast")
    return `ESCALATE: this task is too long for the fast model and deep is unavailable${choice.note ? ` (${choice.note})` : ""}. Call local_ask again with steps (one short instruction each), or do it yourself.`;
  const fast = { ...MODELS.fast, key: "fast", id: FAST_ID };
  const deep = { ...MODELS.deep, key: "deep", id: deepId };
  const askDeep = () => {
    job.model = "deep";
    job.modelId = deepId;
    const ask = () => localAsk(deep, args, text);
    return wantsDeep ? withDeepLease(deepId, ask) : holdDeep(deepId, ask);
  };
  const askFast = async (exact) => {
    const id = await ensureModel(FAST_ID, { exact, image: wantsImage });
    const cfg = id === FAST_ID ? fast : deep;
    job.model = cfg.key;
    job.modelId = id;
    return holdDeep(id, () => localAsk(cfg, args, text));
  };
  job.note = choice.note;
  try {
    if (choice.key !== "deep") return await askFast(false);
    try {
      return await askDeep();
    } catch (err) {
      if (err instanceof EmptyReply) throw err;
      job.note = `deep failed (${err.message}), ran on fast`;
      return await askFast(true);
    }
  } catch (err) {
    if (!(err instanceof EmptyReply)) throw err;
    // One retry: on deep if only fast has been tried and deep fits, else on fast.
    const why = [job.note, err.message].filter(Boolean).join("; ");
    const untried = job.model === "fast" && choice.key === "fast" && !choice.note;
    if (untried && deepId && (!wantsImage || (await deepIsVision(deepId)))) {
      const swap = await swapToDeep(deepId, { small: true });
      if (swap.ok) {
        job.note = `${why}; retried on deep`;
        return askDeep();
      }
      job.note = `${why}; deep skipped: ${swap.reason}; retried on fast`;
    } else job.note = `${why}; retried on fast`;
    return askFast(true);
  }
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
      job.answer = `Local model failed (${err.message}). Do the job yourself.`;
      job.status = "failed";
    }
    job.secs = Math.round((Date.now() - started) / 1000);
    // Kept on disk so a later turn, served by a new process, can still collect the answer.
    await NodeFSP.mkdir(RESULTS_DIR, { recursive: true })
      .then(() => NodeFSP.writeFile(`${RESULTS_DIR}/${jobId}.json`, JSON.stringify(job)))
      .catch(() => {});
    await log({
      id: jobId,
      v: LOG_VERSION,
      kind: args.kind ?? "other",
      model: job.model ?? "fast",
      model_id: job.modelId,
      ...(job.note ? { route_note: job.note } : {}),
      task: String(args.task ?? args.steps?.[0]?.instruction).slice(0, 200),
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
        serverInfo: { name: "local-gemma", version: "1.4.0" },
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
