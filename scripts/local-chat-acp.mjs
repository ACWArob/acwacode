#!/usr/bin/env node
// A chat-only ACP agent for local models served by LM Studio. "Basic" streams Gemma directly; "deep"
// streams the big local Qwen, the default when it is installed (Gemma answers when it doesn't fit). "Assisted" has a reasoner (local Qwen if it fits, else a hosted CLI)
// plan, runs the steps on Gemma, then has the reasoner check and assemble the answer.
// Zero dependencies: copy it anywhere and point a Local ACP command instance at it.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";

import { isCodeFile, repoMap } from "./local-repo-map.mjs";

const BASE = (process.env.LOCAL_MODEL_URL ?? "http://localhost:1111/v1").replace(/\/+$/, "");
// LM Studio's REST listing (model "type") lives beside the OpenAI-compatible /v1 routes.
const ROOT = BASE.replace(/\/v1$/, "");
const LOCAL_MODEL = process.env.LOCAL_MODEL ?? "gemma-4-e4b-it";
const LMS = NodePath.join(NodeOS.homedir(), ".lmstudio", "bin", "lms");
const CONTEXT_LENGTH = 16384;
const INPUT_TOKEN_BUDGET = 11000;
const MAX_TOKENS = 1500;
const STEP_MAX_TOKENS = 700;
const IMAGE_TOKENS = 800;
const MAX_IMAGES = 2;
const FILE_CHAR_CAP = 12000;
const REASONER_PROMPT_CAP = 12000;
const REASONER_TIMEOUT_MS = 90000;
const MAX_STEPS = 5;
const LOAD_TIMEOUT_MS = 180000;
const COMPLETION_TIMEOUT_MS = 300000;
const DESCRIBE_MAX_TOKENS = 700;

// The 9B fits beside a browser on a 24 GB Mac; the 27B is used only when it is the one installed.
const DEEP_MODEL_PATTERNS = [/gemma-4-12b/i, /qwen3\.5.*9b/i, /qwen3\.8.*27b/i];
const DEEP_CONTEXT_LENGTH = 8192;
// Context lengths to load with, largest first; the memory guard picks.
const FAST_CONTEXTS = [32768, 16384];
const DEEP_CONTEXTS = [32768, 24576, 16384];
// The agent's steps are small enough for deep's shortest context, when only that fits.
const AGENT_DEEP_CONTEXTS = [...DEEP_CONTEXTS, DEEP_CONTEXT_LENGTH];
// LM Studio's REST load rejects the KV cache fields; the SDK it ships with its plugins takes them.
const SDK_PATHS = process.env.LOCAL_LMSTUDIO_SDK
  ? [process.env.LOCAL_LMSTUDIO_SDK]
  : ["rag-v1", "js-code-sandbox"].map((plugin) =>
      NodePath.join(
        NodeOS.homedir(),
        ".lmstudio/extensions/plugins/lmstudio",
        plugin,
        "node_modules/@lmstudio/sdk/dist/index.mjs",
      ),
    );
// Input + output must stay under the 8k context; token estimates are rough (chars / 4).
const DEEP_LAST_TURN_CHARS = 14000;
const DEEP_MAX_TOKENS = 2500;
const DEEP_LOAD_TIMEOUT_MS = 300000;
const DEEP_COMPLETION_TIMEOUT_MS = 600000;
const DEEP_LOOKUP_TTL_MS = 30000;
const VISION_LOOKUP_TTL_MS = 60000;
// Deep leaves soon after a job: left loaded, it pushed a 24 GB Mac steadily into swap.
const DEEP_TTL_SECONDS = 300;
const FAST_TTL_SECONDS = 600;
// vm_stat free pages say nothing useful on macOS; memory_pressure's free percentage does.
const DEEP_MIN_FREE_PERCENT = 25;
const DEEP_REFUSAL_BACKOFF_MS = 5 * 60000;
// One local chat model at a time across every process that calls LM Studio. This file says a swap is
// under way, or that deep work was recent; apps/server/src/textGeneration/localGemma.ts reads it too.
const LEASE = NodePath.join(NodeOS.homedir(), ".kotrai-local", "deep.json");
const LEASE_BEAT_MS = 30000;
const SWAP_STALE_MS = 90000;
const SWAP_POLL_MS = Number(process.env.LOCAL_SWAP_POLL_MS) || 1000;
const BUSY_WAIT_MS = 120000;

const BASIC = "gemma-basic";
export const ASSISTED = "gemma-assisted";
export const DEEP = "qwen-deep";
const PLANNER_UNAVAILABLE = "(Planner unavailable, answered by Gemma alone.)";
const CHECKER_UNAVAILABLE = "(Checker unavailable, this answer was not verified.)";
// Shown as a small chip beside the answer, never as part of the reply.
export const DEEP_BUSY = "Mac busy · ran on Gemma E4B";
export const DEEP_REFUSED = "LM Studio refused Qwen · ran on Gemma E4B";
const DEEP_DECLINED = "Ran on Gemma E4B, as you chose";
const DEEP_MISSING = "Qwen not installed · ran on Gemma E4B";
const EMPTY_REPLY = "The local model returned nothing twice. Ask again or use a bigger agent.";
const IMAGE_DESCRIPTION_HEADER = "[Description of the attached image(s), written by Gemma]";

const SYSTEM_PROMPT =
  "You are a fast local assistant running on the user's Mac. Answer only, concisely, with no preamble. " +
  "You cannot run tools or see files unless they are pasted or attached. If a task needs tools, " +
  "code execution, browsing or deep multi-step reasoning, say so in one line and suggest a bigger agent.";

const STEP_SYSTEM_PROMPT =
  "You are doing one small step of a larger task. Follow the instruction exactly and output only " +
  "what it asks for, in the format it asks for. Do not add introductions or explanations.";

const REASONER_SYSTEM_PROMPT =
  "You have no tools. Do not read, write or run anything. Reply with only what the prompt asks for.";

const DEEP_PROMPT_BASE =
  "You are a careful local assistant running on the user's Mac. Answer only, clearly, with no preamble. " +
  "You cannot run tools, browse or open files unless their text is pasted or attached. ";
const DEEP_SYSTEM_PROMPT = `${DEEP_PROMPT_BASE}Images reach you only as text descriptions written by another model.`;
const DEEP_VISION_SYSTEM_PROMPT = `${DEEP_PROMPT_BASE}You can see attached images.`;

const DESCRIBE_SYSTEM_PROMPT =
  "Describe images for a text-only model that cannot see them. Transcribe all visible text, numbers and " +
  "code exactly, then describe the layout, objects, charts and anything relevant to the user's request. " +
  "Do not answer the request and do not add opinions.";

/** Removes the coding-agent instructions kotrai wraps around ACP prompts; a chat model only needs the request. */
function stripHostWrappers(text) {
  let out = text
    .replace(/<t3_code_instructions>[\s\S]*?<\/t3_code_instructions>/g, "")
    .replace(/<runtime_info>[\s\S]*?<\/runtime_info>/g, "")
    .replace(/<pull_request_linking>[\s\S]*?<\/pull_request_linking>/g, "");
  const request = /<user_request>\n?([\s\S]*?)\n?<\/user_request>/.exec(out);
  if (request) out = out.replace(request[0], request[1]);
  return out.trim();
}

function capText(text, cap) {
  return text.length <= cap
    ? text
    : `${text.slice(0, cap)}\n[truncated: ${text.length - cap} more characters not shown]`;
}

const fileSection = (name, text) =>
  `--- ${name} ---\n${capText(text, FILE_CHAR_CAP)}\n--- end of ${name} ---`;

const looksBinary = (text) => text.slice(0, 8000).includes("\u0000");

/**
 * Turns ACP prompt blocks into one user turn: text (host wrappers removed, text attachments inlined),
 * image data URLs, and a list of attachments for the planner. `readText(path)` returns a file's text or undefined.
 */
export function promptToUserTurn(blocks, readText) {
  const texts = [];
  const files = [];
  const images = [];
  const attachments = [];
  const inlineFile = (name, path) => {
    const text = readText(path);
    if (text === undefined) return files.push(`[${name}: could not be read]`);
    if (looksBinary(text)) return files.push(`[${name}: binary file, not shown]`);
    attachments.push(`${name} (${text.length} chars)`);
    files.push(fileSection(name, text));
  };
  for (const block of blocks ?? []) {
    switch (block?.type) {
      case "text":
        texts.push(block.text ?? "");
        break;
      case "image":
        if (typeof block.data === "string" && block.data.length > 0) {
          images.push(`data:${block.mimeType ?? "image/png"};base64,${block.data}`);
          attachments.push("image");
        }
        break;
      case "resource": {
        const resource = block.resource ?? {};
        const name = NodePath.basename(String(resource.uri ?? "resource"));
        if (typeof resource.text === "string") {
          attachments.push(`${name} (${resource.text.length} chars)`);
          files.push(fileSection(name, resource.text));
        } else if (typeof resource.blob === "string" && /^image\//.test(resource.mimeType ?? "")) {
          images.push(`data:${resource.mimeType};base64,${resource.blob}`);
          attachments.push("image");
        } else {
          files.push(`[${name}: binary resource, not shown]`);
        }
        break;
      }
      case "resource_link": {
        const uri = String(block.uri ?? "");
        const name = block.name ?? NodePath.basename(uri);
        if (uri.startsWith("file://")) inlineFile(name, NodeURL.fileURLToPath(uri));
        else files.push(`[Link: ${name} ${uri}]`);
        break;
      }
      case "audio":
        files.push("[Audio attachment: this model cannot listen to audio]");
        break;
      default:
        break;
    }
  }
  // kotrai lists attachments as saved paths; images also arrive as image blocks, so only files are read.
  const text = stripHostWrappers(texts.join("\n\n")).replace(
    /\[Attached (\w+) "([^"]*)" is saved at: (.+?)(?: \(text extracted to: (.+?)\))?\]/g,
    (_match, type, name, path, extracted) => {
      if (type === "image") return "";
      inlineFile(name, extracted ?? path);
      return "";
    },
  );
  return {
    text: [text.trim(), ...files].filter((part) => part.length > 0).join("\n\n"),
    images,
    attachments,
  };
}

// Token budget: a request is folded to stay under this share of the loaded context.
const FOLD_AT = 0.7;
const REPLY_MARGIN_TOKENS = 256;
const SHRINK_FLOOR_CHARS = 600;
const SAVED_AT = /lines? cut, full output at ([^\n]{1,300}?) \.\.\.\]/;
const FOLD_HEADER = "Earlier in this chat, folded to save context:";
const outputDir = () =>
  process.env.LOCAL_OUTPUT_DIR ?? NodePath.join(NodeOS.homedir(), ".kotrai-local", "outputs");
const OUTPUTS_KEPT = 50;

/** LM Studio's wordings for a request that doesn't fit the loaded context. */
export const isContextExceeded = (text) =>
  /exceeds? the (?:available )?context|context size has been exceeded|exceed_context_size|context_length_exceeded|greater than the context length/i.test(
    String(text),
  );

const textOf = (content) =>
  typeof content === "string" ? content : content.map((part) => part.text ?? "").join("\n");

/** A rough count, four characters to a token, for OpenAI-shaped messages. */
export const estimateRequestTokens = (messages) =>
  messages.reduce(
    (total, { content }) =>
      total +
      4 +
      Math.ceil(textOf(content).length / 4) +
      (typeof content === "string"
        ? 0
        : IMAGE_TOKENS * content.filter((part) => part.type === "image_url").length),
    0,
  );

/** The input tokens to aim under for a model loaded with `context` that may answer `maxTokens`. */
export const inputBudget = (context, maxTokens) =>
  Math.max(500, Math.floor(Math.min(context * FOLD_AT, context - maxTokens - REPLY_MARGIN_TOKENS)));

/** The head and tail of `text` within about `cap` characters, saying how many lines went. */
export function cutMiddle(text, cap, fullAt) {
  if (text.length <= cap) return text;
  const headEnd = Math.floor(cap * 0.6);
  const tailStart = text.length - (cap - headEnd);
  const before = text.lastIndexOf("\n", headEnd);
  const after = text.indexOf("\n", tailStart);
  const head = before > headEnd / 2 ? before : headEnd;
  const tail = after >= 0 && after - tailStart < (cap - headEnd) / 2 ? after + 1 : tailStart;
  const lines = text.slice(head, tail).split("\n").filter(Boolean).length || 1;
  const full = fullAt ? `, full output at ${fullAt}` : "";
  return `${text.slice(0, head)}\n[... ${lines} ${lines === 1 ? "line" : "lines"} cut${full} ...]\n${text.slice(tail)}`;
}

function digest(messages, maxChars) {
  const lines = messages.map(
    ({ role, content }) => `- ${role}: ${textOf(content).replace(/\s+/g, " ").slice(0, 160)}`,
  );
  let dropped = 0;
  while (lines.length > 1 && lines.join("\n").length > maxChars) {
    lines.shift();
    dropped += 1;
  }
  return [...(dropped ? [`(${dropped} older messages left out)`] : []), ...lines].join("\n");
}

const withText = (message, text) => ({
  ...message,
  content:
    typeof message.content === "string"
      ? text
      : message.content.map((part) => (part.type === "text" ? { ...part, text } : part)),
});

/** Cuts the middle out of the longest text in `list[from, to)` while `over()` says it's too big. */
function cutLongest(list, from, to, over) {
  while (over()) {
    let longest = -1;
    for (let index = from; index < to; index += 1) {
      if (list[index].role === "system") continue;
      const length = textOf(list[index].content).length;
      if (length > SHRINK_FLOOR_CHARS && length > textOf(list[longest]?.content ?? "").length)
        longest = index;
    }
    if (longest < 0) return;
    const text = textOf(list[longest].content);
    const cap = Math.max(SHRINK_FLOOR_CHARS / 2, Math.floor(text.length / 2));
    // A second cut keeps where the whole output was saved, unless naming it would stop the shrinking.
    const kept = cutMiddle(text, cap, SAVED_AT.exec(text)?.[1]);
    list[longest] = withText(
      list[longest],
      kept.length < text.length ? kept : cutMiddle(text, cap),
    );
  }
}

/**
 * `messages` brought under `budget` tokens. The first `pinned` messages stay and older ones become a
 * summary, with `note`, on the last of them. The newest `recent` exchanges have their long texts cut
 * before any but the newest is folded too; then the longest text goes first, pinned or not.
 */
export function fitMessages(messages, budget, pinned = 1, { recent = 1, note = "" } = {}) {
  if (estimateRequestTokens(messages) <= budget) return messages;
  const head = messages.slice(0, pinned);
  const rest = messages.slice(pinned);
  // Roles must keep alternating: after a pinned user message comes the assistant.
  const opener = head.at(-1)?.role === "user" ? "assistant" : "user";
  const keep = opener === "assistant" ? 2 : 1;
  const folded = [];
  const assemble = () => {
    if (folded.length === 0) return [...head, ...rest];
    const last = head.at(-1);
    const summary = [FOLD_HEADER, digest(folded, Math.max(400, budget * 4 * 0.15)), note]
      .filter(Boolean)
      .join("\n");
    return [...head.slice(0, -1), withText(last, `${textOf(last.content)}\n\n${summary}`), ...rest];
  };
  const over = () => estimateRequestTokens(assemble()) > budget;
  const foldDownTo = (size) => {
    while (rest.length > size && over()) {
      folded.push(rest.shift());
      while (rest.length > size && rest[0].role !== opener) folded.push(rest.shift());
    }
  };
  foldDownTo(keep + 2 * (recent - 1));
  if (recent > 1) cutLongest(rest, 0, rest.length - keep, over);
  foldDownTo(keep);
  const fitted = assemble();
  cutLongest(fitted, 0, fitted.length, () => estimateRequestTokens(fitted) > budget);
  return fitted;
}

/** After a "context exceeded" answer: half of what was just sent, however low the estimate was. */
const harderBudget = (sent) => Math.floor(estimateRequestTokens(sent) / 2);

/** Keeps a tool's whole output on disk so a cut one can still be read; undefined if it can't. */
function saveOutput(text) {
  try {
    const dir = outputDir();
    NodeFS.mkdirSync(dir, { recursive: true });
    const file = NodePath.join(dir, `${Date.now()}-${NodeCrypto.randomUUID().slice(0, 6)}.txt`);
    NodeFS.writeFileSync(file, text, { mode: 0o600 });
    for (const old of NodeFS.readdirSync(dir).sort().slice(0, -OUTPUTS_KEPT))
      NodeFS.rmSync(NodePath.join(dir, old), { force: true });
    return file;
  } catch {
    return undefined;
  }
}

function estimateTokens(message) {
  return Math.ceil(message.content.length / 4) + IMAGE_TOKENS * (message.images?.length ?? 0);
}

/**
 * Builds OpenAI chat messages from history ({role, content, images}) for a small context:
 * keeps the newest turns that fit `budget` tokens (always the latest one) and only the newest images.
 */
export function buildChatMessages(
  system,
  history,
  { budget = INPUT_TOKEN_BUDGET, maxImages = MAX_IMAGES } = {},
) {
  let imagesLeft = maxImages;
  const kept = [];
  let used = Math.ceil(system.length / 4);
  for (let index = history.length - 1; index >= 0; index--) {
    const entry = history[index];
    const images = [];
    let content = entry.content;
    for (const image of [...(entry.images ?? [])].reverse()) {
      if (imagesLeft > 0) {
        images.unshift(image);
        imagesLeft--;
      } else {
        content = `${content}\n[earlier image omitted]`;
      }
    }
    const message = { role: entry.role, content, images };
    const cost = estimateTokens(message);
    if (kept.length > 0 && used + cost > budget) break;
    used += cost;
    kept.unshift(message);
  }
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return [{ role: "system", content: system }, ...kept.map(toOpenAiMessage)];
}

function toOpenAiMessage({ role, content, images }) {
  if (!images || images.length === 0) return { role, content };
  return {
    role,
    content: [
      { type: "text", text: content },
      ...images.map((url) => ({ type: "image_url", image_url: { url } })),
    ],
  };
}

/** Messages asking the vision model to describe the turn's images for the text-only deep model. */
export function buildDescribeMessages(request, images) {
  const content = `The user's request, for context:\n${capText(request, 4000)}\n\nDescribe the attached image(s).`;
  return buildChatMessages(DESCRIBE_SYSTEM_PROMPT, [{ role: "user", content, images }], {
    budget: Number.POSITIVE_INFINITY,
  });
}

export const withImageDescription = (content, description) =>
  `${content}\n\n${IMAGE_DESCRIPTION_HEADER}\n${description}`;

/**
 * History for the text-only deep model: images become a note (or, for the latest turn, the given
 * description), and the latest turn is capped so it fits the small deep context.
 */
export function toTextOnlyHistory(history, description, lastTurnChars = DEEP_LAST_TURN_CHARS) {
  return history.map((entry, index) => {
    const last = index === history.length - 1;
    let content = last ? capText(entry.content, lastTurnChars) : entry.content;
    if (last && description) content = withImageDescription(content, description);
    else if ((entry.images?.length ?? 0) > 0 && !content.includes(IMAGE_DESCRIPTION_HEADER))
      content = `${content}\n[${entry.images.length} image(s) were attached here; you cannot see them]`;
    return { role: entry.role, content, images: [] };
  });
}

export const pickDeepModel = (ids) =>
  DEEP_MODEL_PATTERNS.map((pattern) => ids.find((id) => pattern.test(id))).find(
    (id) => id !== undefined,
  );

/** Model keys from `lms ls --json`, or the first column of its plain table output. */
export function parseLmsModelIds(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed))
      return parsed.map((entry) => String(entry?.modelKey ?? entry?.path ?? entry?.id ?? ""));
  } catch {
    // Older lms prints a table.
  }
  return String(stdout)
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0] ?? "")
    .filter((id) => id.length > 0);
}

/** `lms load <id> --estimate-only`: "Estimated Total Memory: 20.97 GiB", plus "will fail to load" when refused. */
export function parseLoadEstimate(text) {
  const total = /Estimated Total Memory:\s*([\d.]+)\s*GiB/i.exec(String(text))?.[1];
  return {
    fits: !/will fail to load/i.test(String(text)),
    totalGiB: total === undefined ? undefined : Number(total),
  };
}

/** Free percentage from `memory_pressure`, or undefined when the line is missing. */
export function parseMemoryPressure(text) {
  const match = /System-wide memory free percentage:\s*(\d+)%/.exec(String(text));
  return match ? Number(match[1]) : undefined;
}

/** "swapping" while a swap runs, "deep" while deep work is recent, then "expired"; "none" otherwise. */
export function leaseState(lease, now = Date.now()) {
  if (typeof lease?.model !== "string") return "none";
  if (lease.swappingAt !== undefined)
    return now - lease.swappingAt < SWAP_STALE_MS ? "swapping" : "none";
  return now - lease.usedAt < DEEP_TTL_SECONDS * 1000 ? "deep" : "expired";
}

function appName(command, hasDocker) {
  if (
    /com\.apple\.Virtualization|com\.docker\.(?:krun|virtualization|hyperkit)|qemu-system/.test(
      command,
    )
  )
    return hasDocker ? "Docker VM" : "Virtual machine";
  if (/\/\.lmstudio\/|\/LM Studio\.app\//.test(command)) return "LM Studio";
  if (/\/Python\.app\/|^\S*python[\d.]*(?:\s|$)/i.test(command)) return "Python job";
  const app = /\/([^/]+?)\.app\//.exec(command)?.[1];
  return app ? app.replace(/^Google /, "") : NodePath.basename(command.split(" ")[0]);
}

/** The apps holding the most memory, from `top -stats pid,mem` and `ps -axo pid=,command=`. */
export function topMemoryUsers(topOutput, psOutput, limit = 3) {
  const commands = new Map(
    String(psOutput)
      .split("\n")
      .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
      .filter(Boolean)
      .map((match) => [match[1], match[2]]),
  );
  const hasDocker = /docker/i.test(psOutput);
  const totals = new Map();
  for (const line of String(topOutput).split("\n")) {
    const match = /^\s*(\d+)\*?\s+(\d+(?:\.\d+)?)([KMG])/.exec(line);
    const command = match && commands.get(match[1]);
    if (!command) continue;
    const gib = Number(match[2]) / { K: 2 ** 20, M: 2 ** 10, G: 1 }[match[3]];
    const name = appName(command, hasDocker);
    totals.set(name, (totals.get(name) ?? 0) + gib);
  }
  return [...totals]
    .map(([name, gib]) => ({ name, gib }))
    .filter((user) => user.gib >= 0.5)
    .sort((a, b) => b.gib - a.gib)
    .slice(0, limit);
}

export const formatMemoryUsers = (users) =>
  users.map((user) => `${user.name} ${user.gib.toFixed(1)} GB`).join(", ");

const withUsers = (notice, users) =>
  users.length === 0 ? notice : `${notice} · top: ${formatMemoryUsers(users)}`;

export const cantFitMessage = ({ reason, top }) =>
  `Deep (local) can't fit right now: ${reason}.${top.length === 0 ? "" : ` Using the most memory: ${formatMemoryUsers(top)}.`}`;

export const loadRefused = (text) => /insufficient system resources/i.test(String(text));

/**
 * Whether deep may load, judged with the other local model already unloaded, so its memory counts as
 * free. `estimate` is the `--estimate-only` run ({ ok, output }), undefined without lms. Swap isn't
 * judged: macOS shrinks the swap file as it empties, so its percentage stays high with RAM free.
 */
export function judgeDeepFit({
  estimate,
  freePercent,
  refusedAt,
  now = Date.now(),
  totalGiB = Number(process.env.LOCAL_TOTAL_GIB) || NodeOS.totalmem() / 2 ** 30,
}) {
  if (refusedAt !== undefined && now - refusedAt < DEEP_REFUSAL_BACKOFF_MS)
    return { ok: false, reason: "LM Studio refused to load it in the last 5 minutes" };
  if (estimate !== undefined) {
    const { fits, totalGiB } = parseLoadEstimate(estimate.output);
    const need = totalGiB === undefined ? "" : ` (needs ~${totalGiB} GiB)`;
    if (!fits) return { ok: false, reason: `LM Studio estimates it won't fit${need}` };
    if (!estimate.ok) return { ok: false, reason: "LM Studio's memory estimate failed" };
  }
  if (freePercent === undefined) return { ok: true, reason: "" };
  // Free memory after the load, not before it: 64% free still crashed the Mac under a 15 GiB model.
  const needGiB = estimate === undefined ? undefined : parseLoadEstimate(estimate.output).totalGiB;
  const after = Math.round(freePercent - ((needGiB ?? 0) / totalGiB) * 100);
  if (after < DEEP_MIN_FREE_PERCENT)
    return {
      ok: false,
      reason: `memory would drop to ${after}% free (need ${DEEP_MIN_FREE_PERCENT}%)`,
    };
  return { ok: true, reason: "" };
}

/** True when LM Studio's /api/v0/models lists `id` with type "vlm" (accepts images). */
export const isVisionModel = (listing, id) =>
  (listing?.data ?? []).some((entry) => entry?.id === id && entry?.type === "vlm");

/** The answer without thinking, including a <think> left open when tokens ran out. */
export const stripThinking = (text) =>
  text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();

/** Messages with "/no_think" appended to the last user turn, Qwen's switch for skipping thinking. */
export function withNoThink(messages) {
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  return messages.map((message, index) => {
    if (index !== lastUser) return message;
    if (typeof message.content === "string")
      return { ...message, content: `${message.content}\n\n/no_think` };
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === "text" ? { ...part, text: `${part.text}\n\n/no_think` } : part,
      ),
    };
  });
}

/** Splits buffered SSE text into complete `data:` payloads; returns the unfinished tail. */
export function parseSseLines(buffer) {
  const lines = buffer.split(/\r?\n/);
  const rest = lines.pop() ?? "";
  const events = [];
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      events.push({ done: true });
      continue;
    }
    try {
      const parsed = JSON.parse(data);
      // LM Studio reports a full context mid-stream, after answering 200.
      if (parsed.error) events.push({ error: String(parsed.error.message ?? parsed.error) });
      if (parsed.usage)
        events.push({
          usage: parsed.usage,
          ...(typeof parsed.model === "string" ? { model: parsed.model } : {}),
        });
      const delta = parsed.choices?.[0]?.delta ?? {};
      events.push({
        text: typeof delta.content === "string" ? delta.content : "",
        thought:
          typeof delta.reasoning_content === "string"
            ? delta.reasoning_content
            : typeof delta.reasoning === "string"
              ? delta.reasoning
              : "",
      });
    } catch {
      // Keep-alive comments and vendor frames are not deltas.
    }
  }
  return { events, rest };
}

/** Parses the planner's reply. Anything unusable means "answer directly". */
export function parsePlan(raw) {
  const text = String(raw ?? "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { direct: true };
  let value;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { direct: true };
  }
  if (value?.direct === true || !Array.isArray(value?.steps)) return { direct: true };
  const rawId = (step) =>
    typeof step?.id === "string" || typeof step?.id === "number" ? String(step.id) : "";
  const seen = new Set(value.steps.map(rawId));
  const used = new Set();
  const steps = [];
  for (const step of value.steps) {
    if (steps.length === MAX_STEPS) break;
    const instruction = typeof step?.instruction === "string" ? step.instruction.trim() : "";
    if (instruction.length === 0) continue;
    let id = rawId(step);
    if (id.length === 0 || used.has(id)) {
      let n = 1;
      while (seen.has(`s${n}`) || used.has(`s${n}`)) n++;
      id = `s${n}`;
    }
    used.add(id);
    const needs = Array.isArray(step.needs) ? step.needs.map(String) : [];
    steps.push({ id, instruction, needs });
  }
  if (steps.length === 0) return { direct: true };
  const ids = new Set(steps.map((step) => step.id));
  for (const step of steps) {
    step.needs = [...new Set(step.needs)].filter((need) => need !== step.id && ids.has(need));
  }
  return {
    direct: false,
    steps: orderSteps(steps),
    final: typeof value.final === "string" ? value.final : "",
  };
}

/** Orders steps so each runs after what it needs; a cycle is broken by dropping needs not yet done. */
export function orderSteps(steps) {
  const done = new Set();
  const ordered = [];
  const pending = [...steps];
  while (pending.length > 0) {
    let index = pending.findIndex((step) => step.needs.every((need) => done.has(need)));
    if (index < 0) {
      index = 0;
      pending[0] = { ...pending[0], needs: pending[0].needs.filter((need) => done.has(need)) };
    }
    const [step] = pending.splice(index, 1);
    done.add(step.id);
    ordered.push(step);
  }
  return ordered;
}

function summarizeHistory(history) {
  return history
    .slice(-6)
    .map(
      (entry) =>
        `${entry.role === "user" ? "User" : "Assistant"}: ${entry.content.replace(/\s+/g, " ").slice(0, 300)}`,
    )
    .join("\n");
}

function fitToCap(head, variable, tail, cap = REASONER_PROMPT_CAP) {
  const room = Math.max(500, cap - head.length - tail.length);
  return `${head}${capText(variable, room)}${tail}`;
}

export function buildPlanPrompt({ request, history, attachments }) {
  const head = [
    "You plan work for a small 4B local model (Gemma). Decide whether it can answer the request alone.",
    "Reply with ONLY JSON, no prose and no code fences.",
    'If the request is simple (chat, a short fact, a simple rewrite, reading one screenshot), reply {"direct": true}.',
    'Otherwise reply {"steps":[{"id":"s1","instruction":"...","needs":[]}],"final":"how to combine the step outputs"}',
    `with at most ${MAX_STEPS} small, explicit, self-contained steps. Each instruction states the exact output format.`,
    '"needs" lists ids of earlier steps whose outputs that step uses. The small model sees only the user\'s request,',
    "the attached images and files, and the outputs it needs. Never ask it to browse, run code or use tools.",
    "",
    history.length > 0 ? `Conversation so far:\n${summarizeHistory(history)}\n` : "",
    attachments.length > 0 ? `Attachments: ${attachments.join(", ")}\n` : "",
    "User request:\n",
  ].join("\n");
  return fitToCap(head, request, "");
}

export function buildStepMessages({ step, outputs, request, images }) {
  const inputs = step.needs
    .filter((need) => outputs.has(need))
    .map((need) => `[${need}]\n${capText(outputs.get(need), 4000)}`)
    .join("\n\n");
  const content = [
    `The user's request, for context:\n${capText(request, 20000)}`,
    inputs.length > 0 ? `Outputs of earlier steps:\n${inputs}` : "",
    `Your step: ${step.instruction}`,
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
  return buildChatMessages(STEP_SYSTEM_PROMPT, [{ role: "user", content, images }], {
    budget: Number.POSITIVE_INFINITY,
  });
}

export function buildCheckPrompt({ request, plan, outputs }) {
  const results = plan.steps
    .map((step) => `[${step.id}] ${step.instruction}\n${capText(outputs.get(step.id) ?? "", 2500)}`)
    .join("\n\n");
  const head = [
    "A small local model worked on the user's request in steps. Write the final answer for the user.",
    "Fix any factual, logic or math errors you find in the step outputs. Do not mention the steps, the plan or the",
    "small model unless something could not be verified; then say so in one short line.",
    "Reply with only the final answer, in Markdown.",
    plan.final ? `\nHow to combine the steps: ${plan.final}` : "",
    `\nStep outputs:\n${capText(results, 7000)}`,
    "\nUser request:\n",
  ].join("\n");
  return fitToCap(head, request, "");
}

/** Removes terminal colours and CLI chrome from a reasoner's printed answer. */
export function cleanCliOutput(text) {
  return String(text)
    .replace(/\u001B\][^\u0007]*(\u0007|\u001B\\)/g, "")
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "")
    .split("\n")
    .filter((line, index) => !(index === 0 && /^\s*[>@]\s+\S+\s+·/.test(line)))
    .join("\n")
    .trim();
}

const log = (message) => process.stderr.write(`[local-chat] ${message}\n`);

class UserFacingError extends Error {}
class DeepRefusedError extends Error {}
let deepRefusedAt; // when LM Studio last refused a real deep load for lack of memory

const execFile = (command, args, { input, cwd, timeout, signal, env } = {}) =>
  new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      command,
      args,
      { cwd, timeout, signal, env, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) =>
        resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr), error }),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });

function findExecutable(name, extraDirs) {
  const dirs = [...(process.env.PATH ?? "").split(NodePath.delimiter), ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = NodePath.join(dir, name);
    try {
      NodeFS.accessSync(candidate, NodeFS.constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return undefined;
}

const modelsUp = (timeoutMs) =>
  fetch(`${BASE}/models`, { signal: AbortSignal.timeout(timeoutMs) })
    .then(async (response) => (response.ok ? ((await response.json()).data ?? []) : undefined))
    .catch(() => undefined);

// Checked before every request: LM Studio unloads the model after 10 idle minutes, and its
// just-in-time reload would use the default context instead of ours.
/** Loaded Gemma or Qwen ids in `lms ps` output, other than `keep`. */
export function otherChatModels(psOutput, keep) {
  const ids = psOutput.match(/[\w./:-]*(?:gemma|qwen)[\w./:-]*/gi) ?? [];
  return [...new Set(ids)].filter((id) => id !== keep && !/embed/i.test(id));
}

const readLease = () => {
  try {
    return JSON.parse(NodeFS.readFileSync(LEASE, "utf8"));
  } catch {
    return undefined;
  }
};

function writeLease(lease) {
  NodeFS.mkdirSync(NodePath.dirname(LEASE), { recursive: true });
  NodeFS.writeFileSync(`${LEASE}.${process.pid}`, JSON.stringify(lease));
  NodeFS.renameSync(`${LEASE}.${process.pid}`, LEASE);
}

const clearLease = () => NodeFS.rmSync(LEASE, { force: true });

/** Marks deep work as recent, unless a swap is under way: its marker must not be overwritten. */
function touchLease(model, usedAt = Date.now()) {
  if (leaseState(readLease()) !== "swapping") writeLease({ model, usedAt });
}

/** Rewrites the lease's timestamp until stopped, so a long job or swap isn't mistaken for a dead one. */
function keepLease(model, field) {
  const write = () =>
    field === "usedAt" ? touchLease(model) : writeLease({ model, [field]: Date.now() });
  write();
  const timer = setInterval(write, LEASE_BEAT_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

let deepJobs = 0;

/** Runs deep work; every caller uses the deep model until it has been idle for its TTL. */
export async function withDeepLease(model, job) {
  const stop = keepLease(model, "usedAt");
  deepJobs += 1;
  try {
    return await job();
  } finally {
    deepJobs -= 1;
    stop();
    touchLease(model);
  }
}

/** Runs one request on a loaded deep model: it can't expire meanwhile, and its idle clock stays. */
export async function holdDeep(model, job) {
  const lease = readLease();
  if (deepJobs > 0 || lease?.model !== model || leaseState(lease) !== "deep") return job();
  const stop = keepLease(model, "usedAt");
  try {
    return await job();
  } finally {
    stop();
    touchLease(model, lease.usedAt);
  }
}

const pause = (signal) =>
  NodeTimersPromises.setTimeout(SWAP_POLL_MS, undefined, { signal }).catch(() => {});

async function waitOutSwap(signal) {
  while (!signal?.aborted && leaseState(readLease()) === "swapping") await pause(signal);
}

/**
 * Runs `job` as the only process unloading or loading a model. A lock nobody has refreshed is taken
 * over. Throws when `signal` aborts.
 */
async function withSwapLock(signal, job) {
  const lock = `${LEASE}.lock`;
  NodeFS.mkdirSync(NodePath.dirname(lock), { recursive: true });
  for (;;) {
    signal?.throwIfAborted();
    try {
      NodeFS.writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const held = NodeFS.statSync(lock, { throwIfNoEntry: false });
    if (held && Date.now() - held.mtimeMs > SWAP_STALE_MS) NodeFS.rmSync(lock, { force: true });
    else await pause(signal);
  }
  const beat = setInterval(() => {
    const now = new Date();
    NodeFS.utimes(lock, now, now, () => {});
  }, LEASE_BEAT_MS);
  beat.unref?.();
  try {
    return await job();
  } finally {
    clearInterval(beat);
    NodeFS.rmSync(lock, { force: true });
  }
}

const loadedModels = async () => (await execFile(LMS, ["ps"], { timeout: 30000 })).stdout;

/** True when any of `ids` is mid-request in `lms ps --json` output. */
function isBusy(psJson, ids) {
  try {
    return JSON.parse(psJson).some(
      (entry) =>
        ids.includes(entry.identifier ?? entry.modelKey) &&
        ((entry.status ?? "idle") !== "idle" || entry.queued > 0),
    );
  } catch {
    return false;
  }
}

/** Unloads the other chat models once their current requests finish; false if they never did. */
async function unloadOthers(ps, keep, signal) {
  // Only chat models go: `--all` would also drop the embeddings model.
  const others = otherChatModels(ps, keep);
  if (others.length === 0) return true;
  const until = Date.now() + BUSY_WAIT_MS;
  while (isBusy((await execFile(LMS, ["ps", "--json"], { timeout: 30000 })).stdout, others)) {
    if (signal?.aborted || Date.now() >= until) return false;
    await pause(signal);
  }
  for (const other of others) await execFile(LMS, ["unload", other], { timeout: 60000 });
  return true;
}

async function startServer() {
  if ((await modelsUp(3000)) === undefined) {
    await execFile(LMS, ["server", "start"], { timeout: 60000 });
  }
}

/** The load settings only the SDK can set all of. */
export const loadConfig = (contextLength) => ({
  contextLength,
  flashAttention: true,
  llamaKCacheQuantizationType: "q8_0",
  llamaVCacheQuantizationType: "q8_0",
  maxParallelPredictions: 1,
});

/** False when the SDK is missing or turns the load down for anything but memory. */
async function sdkLoad(model, { context, ttl, timeoutMs }) {
  const path = SDK_PATHS.find((candidate) => NodeFS.existsSync(candidate));
  if (path === undefined) return false;
  let client;
  // Not AbortSignal.timeout: it would fire after the client closed, and the SDK's listener then
  // throws "terminated channel" uncaught, killing this process minutes after a good load.
  const expiry = new AbortController();
  const timer = setTimeout(() => expiry.abort(), timeoutMs);
  try {
    const { LMStudioClient } = await import(NodeURL.pathToFileURL(path).href);
    // stdout carries the agent protocol, so the SDK must not log there.
    client = new LMStudioClient({
      baseUrl: ROOT.replace(/^http/, "ws"),
      logger: { info: log, warn: log, error: log, debug: () => {} },
    });
    await client.llm.load(model, {
      identifier: model,
      ttl,
      config: loadConfig(context),
      signal: expiry.signal,
      verbose: false,
    });
    return true;
  } catch (error) {
    if (loadRefused(error?.message)) throw error;
    log(`SDK load failed, using lms load: ${String(error?.message).slice(0, 300)}`);
    return false;
  } finally {
    clearTimeout(timer);
    await client?.[Symbol.asyncDispose]?.().catch(() => {});
  }
}

async function loadModel(model, deep, context) {
  const ttl = deep ? DEEP_TTL_SECONDS : FAST_TTL_SECONDS;
  const timeoutMs = deep ? DEEP_LOAD_TIMEOUT_MS : LOAD_TIMEOUT_MS;
  const refused = () => {
    if (!deep) throw new UserFacingError(`LM Studio refused to load ${model}: not enough memory.`);
    deepRefusedAt = Date.now();
    throw new DeepRefusedError(`LM Studio refused to load ${model}`);
  };
  try {
    if (await sdkLoad(model, { context, ttl, timeoutMs })) return;
  } catch {
    refused();
  }
  const loaded = await execFile(
    LMS,
    [
      "load",
      model,
      "--context-length",
      String(context),
      "--parallel",
      "1",
      "--ttl",
      String(ttl),
      "-y",
    ],
    { timeout: timeoutMs },
  );
  if (loadRefused(`${loaded.stdout}\n${loaded.stderr}`)) refused();
  if (!loaded.ok) log(`lms load failed: ${loaded.stderr.slice(0, 300)}`);
}

/** How `model` is loaded, from LM Studio's `/api/v1/models`; undefined when unknown. */
const loadedSettings = (listing, model) =>
  (listing?.models ?? [])
    .flatMap((entry) => entry?.loaded_instances ?? [])
    .find((instance) => String(instance?.id).includes(model))?.config;

export const loadedContext = (listing, model) => loadedSettings(listing, model)?.context_length;

/**
 * Whether a loaded copy has less context than a load here would give it. Deep may be loaded small
 * to fit in memory, with all of it for one request; LM Studio's own reload splits it four ways.
 */
export const isShortLoad = (settings, deep) =>
  settings?.context_length < CONTEXT_LENGTH &&
  !(deep && settings.context_length >= DEEP_CONTEXT_LENGTH && settings.parallel === 1);

const fetchListing = () =>
  fetch(`${ROOT}/api/v1/models`, { signal: AbortSignal.timeout(5000) })
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined);

const fetchLoadedContext = async (model) => loadedContext(await fetchListing(), model);

async function requireServer(model) {
  if ((await modelsUp(5000)) !== undefined) return;
  throw new UserFacingError(
    NodeFS.existsSync(LMS)
      ? `LM Studio's server isn't answering at ${BASE}. Open LM Studio and start its server, then try again.`
      : `No local model server at ${BASE}. Install LM Studio, load ${model}, and start its server on that port (or set LOCAL_MODEL_URL).`,
  );
}

async function memoryUsers() {
  const [top, ps] = await Promise.all([
    execFile("top", ["-l", "1", "-o", "mem", "-n", "40", "-stats", "pid,mem"], { timeout: 20000 }),
    execFile("ps", ["-axo", "pid=,command="], { timeout: 10000 }),
  ]);
  return topMemoryUsers(top.stdout, ps.stdout);
}

/** The memory guard's verdict for the first of `contexts` that fits, with that `context`. */
async function measureFit(model, contexts) {
  const pressure = await execFile("memory_pressure", [], { timeout: 10000 });
  let verdict;
  for (const context of contexts) {
    const estimate = NodeFS.existsSync(LMS)
      ? await execFile(
          LMS,
          [
            "load",
            model,
            "--context-length",
            String(context),
            "--parallel",
            "1",
            "--estimate-only",
          ],
          { timeout: 30000 },
        )
      : undefined;
    verdict = judgeDeepFit({
      estimate: estimate && { ok: estimate.ok, output: `${estimate.stdout}\n${estimate.stderr}` },
      freePercent: pressure.ok ? parseMemoryPressure(pressure.stdout) : undefined,
    });
    if (verdict.ok) return { ...verdict, context };
  }
  return verdict;
}

/**
 * Makes the deep model the loaded one: lets the other model finish, unloads it, then measures.
 * LM Studio's estimate counts whatever is still loaded, so measuring first always said no.
 * `retry` skips the pause after a refused load. Returns { ok } or { ok: false, reason, refused, top }.
 */
export async function swapToDeep(deepId, { signal, retry = false, small = false } = {}) {
  const hasLms = NodeFS.existsSync(LMS);
  await waitOutSwap(signal);
  signal?.throwIfAborted();
  const alreadyLoaded = async () => {
    const state = hasLms ? await loadedWell(deepId, small) : { ps: "", present: false, ok: false };
    if (state.ok) touchLease(deepId);
    return state;
  };
  if ((await alreadyLoaded()).ok) return { ok: true };
  const cantFit = async (reason, refused = false) => ({
    ok: false,
    reason,
    refused,
    top: await memoryUsers(),
  });
  const backoff = judgeDeepFit({ refusedAt: retry ? undefined : deepRefusedAt });
  if (!backoff.ok) return cantFit(backoff.reason);
  return withSwapLock(signal, async () => {
    // Another process may have loaded it while this one waited for the lock.
    const { ps, present, ok } = await alreadyLoaded();
    if (ok) return { ok: true };
    const stop = keepLease(deepId, "swappingAt");
    let loaded = false;
    try {
      if (hasLms) {
        await startServer();
        // A copy loaded with too little context goes too.
        const drained = await unloadOthers(ps, present ? undefined : deepId, signal);
        signal?.throwIfAborted();
        if (!drained) {
          if (!present) return await cantFit("the other local model stayed busy for 2 minutes");
          loaded = true;
          return { ok: true };
        }
      }
      const verdict = await measureFit(deepId, small ? AGENT_DEEP_CONTEXTS : DEEP_CONTEXTS);
      signal?.throwIfAborted();
      if (!verdict.ok) {
        log(`deep model skipped: ${verdict.reason}`);
        return await cantFit(verdict.reason);
      }
      if (hasLms) await loadModel(deepId, true, verdict.context);
      loaded = true;
      return { ok: true };
    } catch (error) {
      if (!(error instanceof DeepRefusedError)) throw error;
      return await cantFit("LM Studio refused to load it: not enough memory", true);
    } finally {
      stop();
      if (loaded) writeLease({ model: deepId, usedAt: Date.now() });
      else clearLease();
    }
  });
}

/** True once deep work has been over for its TTL, so the next small job swaps back. */
export const deepIdle = () => leaseState(readLease()) === "expired";

/** The loaded deep model that small jobs should use for now, or undefined. */
export async function sharedDeepModel({ image = false, signal } = {}) {
  await waitOutSwap(signal);
  const lease = readLease();
  if (leaseState(lease) !== "deep") return undefined;
  if (NodeFS.existsSync(LMS) && !(await loadedModels()).includes(lease.model)) return undefined;
  if (image && !(await deepIsVision(lease.model))) return undefined;
  return lease.model;
}

/** Whether `model` is loaded, and with no less context than a load here would give it. */
async function loadedWell(model, deep = false) {
  const ps = await loadedModels();
  const present = ps.includes(model);
  // LM Studio's just-in-time load can leave it with less context than any load here would.
  const short = present && isShortLoad(loadedSettings(await fetchListing(), model), deep);
  return { ps, present, ok: present && !short };
}

const loadFast = (model, signal) =>
  withSwapLock(signal, async () => {
    const { ps, present, ok } = await loadedWell(model);
    if (ok) return;
    const drained = await unloadOthers(ps, present ? undefined : model, signal);
    signal?.throwIfAborted();
    if (!drained) {
      if (present) return;
      throw new UserFacingError("The other local model is still busy. Try again in a minute.");
    }
    const stop = keepLease(model, "swappingAt");
    try {
      // The smallest length is what loads when even that fails the guard, as before.
      const fit = await measureFit(model, FAST_CONTEXTS);
      signal?.throwIfAborted();
      await loadModel(model, false, fit.context ?? FAST_CONTEXTS.at(-1));
    } finally {
      stop();
      clearLease();
    }
  });

/**
 * Loads `model` and returns the id to call. While deep work is recent that is the deep model, so the
 * two never sit in memory together; `exact` swaps back for a caller that needs this very model.
 * Checked before every request: LM Studio's just-in-time reload would use its own context length.
 */
export async function ensureModel(
  model,
  { deep = false, exact = false, image = false, small = false, signal } = {},
) {
  if (deep) {
    const swap = await swapToDeep(model, { signal, small });
    if (!swap.ok) throw new DeepRefusedError(swap.reason);
  } else {
    if (!exact) {
      const shared = await sharedDeepModel({ image, signal });
      if (shared !== undefined) return shared;
    }
    await waitOutSwap(signal);
    signal?.throwIfAborted();
    if (NodeFS.existsSync(LMS)) {
      await startServer();
      if (!(await loadedWell(model)).ok) await loadFast(model, signal);
    }
  }
  await requireServer(model);
  return model;
}

/** Streams one chat completion; calls onText per delta and returns the full text. */
/** The context `model` is loaded with, or what the old load would have given it. */
const contextOf = async (model) =>
  (await fetchLoadedContext(model)) ??
  (DEEP_MODEL_PATTERNS.some((pattern) => pattern.test(model))
    ? DEEP_CONTEXT_LENGTH
    : CONTEXT_LENGTH);

async function streamCompletion({
  model,
  messages,
  maxTokens,
  signal,
  onText,
  onThought,
  timeoutMs = COMPLETION_TIMEOUT_MS,
}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  let streamed = "";
  const send = (messages) =>
    holdDeep(model, () =>
      streamCompletionUntil({
        model,
        messages,
        maxTokens,
        signal: AbortSignal.any([signal, timeout]),
        onText: (text) => {
          streamed += text;
          onText?.(text);
        },
        onThought,
      }),
    );
  try {
    const sent = fitMessages(messages, inputBudget(await contextOf(model), maxTokens));
    try {
      return await send(sent);
    } catch (error) {
      if (!isContextExceeded(error?.message)) throw error;
      // A reply cut off part way is kept: asking again would show it twice.
      return streamed || (await send(fitMessages(sent, harderBudget(sent))));
    }
  } catch (error) {
    if (timeout.aborted && !signal.aborted) {
      throw new UserFacingError(
        `${model} took over ${Math.round(timeoutMs / 60000)} minutes and was stopped.`,
      );
    }
    throw error;
  }
}

async function streamCompletionUntil({
  model,
  messages,
  maxTokens,
  signal,
  onText,
  onThought,
}) {
  let response;
  try {
    response = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: maxTokens,
        temperature: 0.3,
        // Thinking can spend the whole cap before the answer starts, leaving a blank reply.
        reasoning_effort: "none",
      }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new UserFacingError(`Couldn't reach the local model at ${BASE} (${error.message}).`);
  }
  if (!response.ok || response.body === null) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new UserFacingError(
      `The local model returned ${response.status}: ${detail || "no details"}`,
    );
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const parsed = parseSseLines(buffer);
    buffer = parsed.rest;
    for (const event of parsed.events) {
      if (event.usage) logUsage(event.model ?? model, event.usage);
      if (event.done) return full;
      if (event.error) throw new UserFacingError(`The local model failed: ${event.error}`);
      if (event.thought) onThought?.(event.thought);
      if (event.text) {
        full += event.text;
        onText?.(event.text);
      }
    }
  }
  return full;
}

const USAGE_LOG = NodePath.join(NodeOS.homedir(), ".kotrai-local", "usage.jsonl");

/** Appends this completion's token counts for the weekly usage report; never fails the turn. */
function logUsage(model, usage) {
  const entry = {
    at: new Date().toISOString(),
    source: "local-chat",
    model,
    input_tokens: usage.prompt_tokens ?? 0,
    output_tokens: usage.completion_tokens ?? 0,
  };
  try {
    NodeFS.mkdirSync(NodePath.dirname(USAGE_LOG), { recursive: true });
    NodeFS.appendFileSync(USAGE_LOG, `${JSON.stringify(entry)}\n`);
  } catch {}
}

let deepLookup;
/** The installed Qwen deep model id, or undefined. `available` is a /v1/models list already fetched. */
async function findDeepModel(available) {
  if (process.env.LOCAL_DEEP_MODEL) return process.env.LOCAL_DEEP_MODEL;
  if (deepLookup !== undefined && Date.now() - deepLookup.at < DEEP_LOOKUP_TTL_MS) {
    return deepLookup.id;
  }
  const listed = available ?? (await modelsUp(1500)) ?? [];
  let id = pickDeepModel(listed.map((entry) => String(entry?.id ?? "")));
  if (id === undefined && NodeFS.existsSync(LMS)) {
    const ls = await execFile(LMS, ["ls", "--json"], { timeout: 15000 });
    if (ls.ok) id = pickDeepModel(parseLmsModelIds(ls.stdout));
  }
  deepLookup = { at: Date.now(), id };
  return id;
}

let visionLookup;
/** Whether LM Studio lists the deep model as vision-capable; a failed lookup means no. */
async function deepIsVision(deepId) {
  if (visionLookup?.id === deepId && Date.now() - visionLookup.at < VISION_LOOKUP_TTL_MS) {
    return visionLookup.vision;
  }
  const vision = await fetch(`${ROOT}/api/v0/models`, { signal: AbortSignal.timeout(5000) })
    .then(async (response) => (response.ok ? isVisionModel(await response.json(), deepId) : false))
    .catch(() => false);
  visionLookup = { id: deepId, at: Date.now(), vision };
  return vision;
}

let reasonerDir;
function emptyReasonerDir() {
  reasonerDir ??= NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "local-chat-reasoner-"));
  return reasonerDir;
}

/** The reasoner commands to try, in order. Each takes the prompt on stdin or argv and prints the answer. */
function reasonerBackends(prompt) {
  const override = process.env.ASSIST_REASONER_CMD;
  if (override) {
    const [command, ...args] = override.trim().startsWith("[") ? JSON.parse(override) : [override];
    return [{ name: "custom", command, args, input: prompt }];
  }
  const raw = (process.env.ASSIST_REASONER ?? "auto").toLowerCase();
  const choice = raw === "hosted" ? "auto" : raw;
  const home = NodeOS.homedir();
  const common = ["/opt/homebrew/bin", "/usr/local/bin", NodePath.join(home, ".local", "bin")];
  const backends = [];
  if (choice === "auto" || choice === "opencode") {
    const command = findExecutable("opencode", [
      NodePath.join(home, ".opencode", "bin"),
      ...common,
    ]);
    if (command) {
      backends.push({
        name: "opencode",
        command,
        args: [
          "run",
          "-m",
          process.env.ASSIST_OPENCODE_MODEL ?? "opencode/deepseek-v4.1-flash-free",
          `${REASONER_SYSTEM_PROMPT}\n\n${prompt}`,
        ],
        input: "",
        env: {
          ...process.env,
          OPENCODE_PERMISSION: JSON.stringify({ edit: "deny", bash: "deny", webfetch: "deny" }),
        },
      });
    }
  }
  if (choice === "auto" || choice === "claude") {
    const command = findExecutable("claude", [NodePath.join(home, ".claude", "local"), ...common]);
    if (command) {
      backends.push({
        name: "claude",
        command,
        args: [
          "-p",
          "--model",
          "haiku",
          "--tools",
          "",
          "--strict-mcp-config",
          "--no-session-persistence",
          "--system-prompt",
          REASONER_SYSTEM_PROMPT,
        ],
        input: prompt,
      });
    }
  }
  return backends;
}

/** Asks the reasoner; returns undefined when no backend answers. */
async function askReasoner(prompt, signal) {
  for (const backend of reasonerBackends(prompt)) {
    const result = await execFile(backend.command, backend.args, {
      input: backend.input,
      cwd: emptyReasonerDir(),
      timeout: REASONER_TIMEOUT_MS,
      signal,
      env: backend.env,
    });
    if (signal.aborted) return undefined;
    const answer = cleanCliOutput(result.stdout);
    if (result.ok && answer.length > 0) return answer;
    log(
      `reasoner ${backend.name} failed: ${(result.stderr || String(result.error)).slice(0, 300)}`,
    );
  }
  return undefined;
}

/** Picker models; `deepId` is the installed Qwen deep model, if any. */
export function modelList(available, deepId) {
  const models = [
    {
      modelId: BASIC,
      name: "Gemma basic (local)",
      description: `${LOCAL_MODEL} on this Mac: direct chat, no tools`,
    },
    {
      modelId: ASSISTED,
      name: "Gemma assisted (local + planner)",
      description: deepId
        ? `${LOCAL_MODEL} does the steps; Qwen plans and checks on this Mac when memory allows`
        : `${LOCAL_MODEL} does the steps; a stronger model plans and checks`,
    },
  ];
  if (deepId) {
    models.push({
      modelId: DEEP,
      name: "Deep (local)",
      description: `${deepId} on this Mac: main local model, stronger answers, reads images when its vision file is installed, no tools`,
    });
  }
  models.push({
    modelId: AGENT,
    name: "Local agent (tools)",
    description: `${deepId ?? LOCAL_MODEL} works in this thread's folder, or ${LOCAL_MODEL} when the Mac is busy: reads and searches files; commands and file writes wait for your approval`,
  });
  for (const entry of available ?? []) {
    const id = String(entry?.id ?? "");
    if (!id || id === LOCAL_MODEL || id === deepId || /embed/i.test(id)) continue;
    models.push({
      modelId: `basic:${id}`,
      name: `${id} (local)`,
      description: "Direct chat, no tools",
    });
  }
  return models;
}

const localModelFor = (mode) =>
  mode.startsWith("basic:") ? mode.slice("basic:".length) : LOCAL_MODEL;

function readTextFile(path) {
  try {
    const stat = NodeFS.statSync(path);
    if (!stat.isFile()) return undefined;
    const handle = NodeFS.openSync(path, "r");
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, FILE_CHAR_CAP * 4 + 1024));
      const read = NodeFS.readSync(handle, buffer, 0, buffer.length, 0);
      const text = buffer.subarray(0, read).toString("utf8");
      return stat.size > read ? `${text}\n[truncated: file is ${stat.size} bytes]` : text;
    } finally {
      NodeFS.closeSync(handle);
    }
  } catch {
    return undefined;
  }
}

// The deep model works in the thread's folder with a few tools. Every reply is grammar-constrained to
// one tool call ("final" is a tool), which took Gemma 12B from 13/30 to 27/30 on simulated agent tasks.
// Reads stay inside the folder; running a command or writing a file waits for the user's approval.
export const AGENT = "local-agent";
const AGENT_MAX_STEPS = 20;
const AGENT_REPLY_TOKENS = 1200;
// E4B answers essays here when the deep model is busy, and other helpers may load it with 8k context.
const FAST_AGENT_REPLY_TOKENS = 2000;
const FAST_AGENT_TASK_CHARS = 8000;
const AGENT_OUTPUT_CAP = 6000;
// What folding tries to leave in place: the newest steps and the last files touched.
const AGENT_RECENT_STEPS = 3;
const AGENT_FILES_LISTED = 12;
const AGENT_COMMAND_TIMEOUT_MS = 60000;
const AGENT_TOOLS = ["repo_map", "list_dir", "read_file", "search", "run", "write_file", "final"];
const AGENT_SYSTEM_PROMPT = `You are a local agent working in the user's folder on their Mac.
Each turn reply with one JSON object: {"tool": "<name>", "args": {...}}. Tools:
- repo_map {"path": ".", "focus": "words"}: outline of the code, most-used files first, with definitions and line numbers. For anything about code, call it before opening files; focus is optional
- list_dir {"path": "."}: list a folder
- read_file {"path": "...", "start_line": 1}: read up to 200 lines of a text file
- search {"pattern": "...", "path": "."}: find lines containing text (plain text, not regex)
- run {"command": "..."}: run a shell command in the folder (reads, file moves, git and test/build scripts run at once; others wait for the user's approval)
  A saved password or token goes in a command as {{secret:NAME}}; you never see its value.
- write_file {"path": "...", "content": "..."}: create or replace a file in the folder
- final {"text": "..."}: your answer to the user; ends the task
If the task is about code, your first call is repo_map: it shows which file to open.
Paths are relative to the folder. A long result is cut in the middle and names a file with all of it, which read_file and search can open.
Use tool results only: never invent file contents or command output.
For counts and sums, have a command compute them (grep -c, wc -l, awk); don't count by eye.
Once a result answers your question, move on: never repeat a call that already worked.
Finish with final as soon as the task is done, and say what you changed.`;
const agentReplyFormat = (tools) => ({
  type: "json_schema",
  json_schema: {
    name: "agent_step",
    strict: true,
    schema: {
      type: "object",
      properties: { tool: { type: "string", enum: tools }, args: { type: "object" } },
      required: ["tool", "args"],
      additionalProperties: false,
    },
  },
});

// The kotrai Chrome extension's tools, offered only to a task that names them.
const BROWSER_TOOLS = [
  "browser_open",
  "browser_read",
  "browser_click",
  "browser_type",
  "browser_select",
  "browser_scroll",
  "browser_wait",
  "browser_done",
];
const BROWSER_PROMPT = `
This task is done in the user's Chrome. More tools:
- browser_open {"url": "..."}: open a web page
- browser_read {}: the page's numbered elements and text; call it after opening or changing a page. {"offset": n} reads on
- browser_click {"ref": 3}: click element 3
- browser_type {"ref": 3, "text": "..."}: fill field 3
- browser_select {"ref": 3, "value": "..."}: choose in dropdown 3
- browser_scroll {"direction": "down"}: move one screen
- browser_wait {"text": "..."}: wait for text to appear
- browser_done {"keepOpen": false}: when finished; true if the user must do something in the page
Never fill passwords or codes: call browser_done with keepOpen true and ask the user.`;

/** T3 Code's MCP server, over the stdio bridge it hands every ACP agent. */
export function openMcpBridge(server, signal) {
  const env = Object.fromEntries((server.env ?? []).map(({ name, value }) => [name, value]));
  const child = NodeChildProcess.spawn(server.command, server.args ?? [], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = new Map();
  let lastId = 0;
  let closed = false;
  const close = () => {
    closed = true;
    for (const resolve of waiting.values()) resolve({ error: { message: "the bridge closed" } });
    waiting.clear();
    child.kill();
  };
  child.on("error", close);
  child.on("close", close);
  child.stdin.on("error", close);
  signal?.addEventListener("abort", close, { once: true });
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  const write = (message) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const request = (method, params) =>
    new Promise((resolve) => {
      if (closed) return resolve({ error: { message: "the bridge closed" } });
      const id = ++lastId;
      waiting.set(id, resolve);
      write({ id, method, params });
    });
  const ready = request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "local-chat", version: "1" },
  }).then(() => write({ method: "notifications/initialized" }));
  return {
    /** The tool's result as text; a failure starts with "Error". */
    async call(name, args) {
      await ready;
      const reply = await request("tools/call", { name, arguments: args });
      if (reply.error) return `Error: ${reply.error.message}`;
      const text = (reply.result?.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      let body;
      try {
        body = JSON.parse(text);
      } catch {}
      if (reply.result?.isError || body?._tag) return `Error: ${body?.message ?? text}`;
      if (!body?.url && !body?.note) return text;
      return [body.url, body.title, body.note, body.page].filter(Boolean).join("\n");
    },
    close,
  };
}

/** A small model writes numbers as strings. */
const browserArgs = (args) =>
  Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      (key === "ref" || key === "ms" || key === "offset") && typeof value === "string"
        ? Number(value)
        : value,
    ]),
  );

/**
 * A page too long for a small context keeps its numbered elements, which every next step needs,
 * and gives up text first. Each is cut at a line.
 */
export function compactPage(result, cap) {
  if (result.length <= cap) return result;
  const split = result.indexOf("\nTEXT\n");
  const lines = (text, limit) =>
    text.length <= limit ? text : text.slice(0, Math.max(text.lastIndexOf("\n", limit), 0));
  if (split < 0) return `${lines(result, cap)}\n[cut]`;
  const elements = result.slice(0, split);
  const kept = lines(elements, Math.floor(cap * 0.75));
  const text = lines(result.slice(split), Math.max(cap - kept.length, 0));
  return [
    kept,
    kept.length < elements.length && "[more elements not shown]",
    text,
    kept.length + text.length < result.length && "[page text cut]",
  ]
    .filter(Boolean)
    .join("\n");
}

/** One agent step from a model reply, or undefined when it can't be read. */
export function parseAgentStep(text, tools = AGENT_TOOLS) {
  const body = stripThinking(String(text ?? ""));
  const start = body.indexOf("{");
  if (start < 0) return undefined;
  for (let end = body.lastIndexOf("}"); end > start; end = body.lastIndexOf("}", end - 1)) {
    try {
      const step = JSON.parse(body.slice(start, end + 1));
      if (step && typeof step.tool === "string" && tools.includes(step.tool)) {
        return {
          tool: step.tool,
          args: step.args && typeof step.args === "object" ? step.args : {},
        };
      }
      return undefined;
    } catch {}
  }
  return undefined;
}

/** The absolute path for `path` when it stays inside `root`, else undefined. */
export function resolveInside(root, path) {
  const base = NodePath.resolve(root);
  const target = NodePath.resolve(base, String(path ?? "."));
  const real = (p) => {
    try {
      return NodeFS.realpathSync(p);
    } catch {
      return NodePath.join(real(NodePath.dirname(p)), NodePath.basename(p));
    }
  };
  const realBase = real(base);
  const realTarget = real(target);
  return realTarget === realBase || realTarget.startsWith(realBase + NodePath.sep)
    ? target
    : undefined;
}

// The full outputs saved for each folder: another thread's stay closed to it.
const savedByFolder = new Map();

function capOutput(folder, text) {
  if (text.length <= AGENT_OUTPUT_CAP) return text;
  const file = saveOutput(text);
  if (file) savedByFolder.set(folder, (savedByFolder.get(folder) ?? new Set()).add(file));
  return cutMiddle(text, AGENT_OUTPUT_CAP, file);
}

const AGENT_TOOL_INFO = {
  repo_map: { kind: "search", title: (a) => `Map ${a.path ?? "."}` },
  list_dir: { kind: "read", title: (a) => `List ${a.path ?? "."}` },
  read_file: { kind: "read", title: (a) => `Read ${a.path ?? ""}` },
  search: { kind: "search", title: (a) => `Search "${String(a.pattern ?? "").slice(0, 60)}"` },
  run: { kind: "execute", title: (a) => String(a.command ?? "").slice(0, 120) },
  write_file: { kind: "edit", title: (a) => `Write ${a.path ?? ""}` },
  ...Object.fromEntries(BROWSER_TOOLS.map((tool) => [tool, { kind: "other", title: () => tool }])),
};

const READ_ONLY_COMMANDS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "rg",
  "find",
  "sort",
  "uniq",
  "cut",
  "pwd",
  "file",
  "stat",
  "du",
  "tree",
  "echo",
  "date",
  "which",
  "diff",
  "jq",
  "nl",
  "basename",
  "dirname",
  "shasum",
  "md5",
  "df",
  "uptime",
  "ps",
]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show", "blame", "shortlog"]);
const SECRET_TOKEN = /\{\{secret:([A-Za-z0-9_.-]+)\}\}/g;
// Only Keychain items the user saved for kotrai, never their other passwords.
const SECRET_SERVICE_PREFIX = "kotrai-";

/** Names of the {{secret:NAME}} tokens in a command. */
export const secretNames = (command) => [
  ...new Set([...String(command ?? "").matchAll(SECRET_TOKEN)].map((m) => m[1])),
];

/** The command with each secret token swapped for its value, or the name of the missing one. */
export async function fillSecrets(command, lookup) {
  let filled = String(command);
  const values = [];
  for (const name of secretNames(command)) {
    const value = await lookup(name);
    if (!value) return { missing: name };
    values.push(value);
    filled = filled.replaceAll(`{{secret:${name}}}`, value);
  }
  return { filled, values };
}

const keychainLookup = async (name) => {
  const found = await execFile(
    "security",
    ["find-generic-password", "-s", `${SECRET_SERVICE_PREFIX}${name}`, "-w"],
    { timeout: 15000 },
  );
  return found.ok ? found.stdout.replace(/\n$/, "") : undefined;
};

const redact = (text, values) =>
  values.reduce((out, value) => out.replaceAll(value, "[secret]"), String(text));

/** True for a command that only reads: allowlisted programs, pipes allowed, no redirects or chaining. */
export function isReadOnlyCommand(command) {
  return isAllowedCommand(command, false);
}

// Everyday work inside the folder that the user doesn't want to approve one by one.
const WORKSPACE_COMMANDS = new Set(["mkdir", "touch", "cp", "mv", "sed"]);
const WORKSPACE_GIT = new Set([
  "add",
  "commit",
  "pull",
  "fetch",
  "push",
  "checkout",
  "switch",
  "stash",
  "merge",
  "restore",
  "tag",
  "branch",
  "remote",
]);
const SCRIPT_RUNNERS = new Set(["npm", "pnpm", "yarn", "bun", "vp"]);
const SCRIPT_VERBS = new Set(["run", "test", "lint", "build", "check", "fmt", "typecheck"]);

/** Read-only commands, plus file and git work inside the folder and the project's own test/build scripts. */
export function isWorkspaceCommand(command, runnable) {
  return isAllowedCommand(command, true, runnable);
}

function isAllowedCommand(command, workspace, runnable = new Set()) {
  const text = String(command ?? "").trim();
  if (!text || /'[^']*$/.test(text.replace(/'[^']*'/g, ""))) return false;
  // Single-quoted text is literal to the shell (awk's $1, sed patterns), so only the rest is checked.
  const bare = text.replace(/'[^']*'/g, "''");
  // No chaining, redirects or substitution, and nothing outside the folder (same rule as read_file).
  if (/[;&><`\n$"\\]/.test(bare) || /(^|\s|=)(\/|~)|\.\./.test(text)) return false;
  return bare.split("|").every((segment) => {
    const words = segment.trim().split(/\s+/);
    const [program, sub] = words;
    // awk can write files or run commands only through system, getline, or print/printf with > or |.
    if (program === "awk") return !/system|getline|\bprintf?\b[^;}]*[>|]/.test(text);
    // The project's own scripts, but not ones the agent wrote this turn.
    if (workspace && /^(node|python3?|bash|sh)$/.test(program ?? "") && sub && !sub.startsWith("-"))
      return runnable.has(sub);
    if (workspace && program === "git") {
      if (READ_ONLY_GIT.has(sub ?? "")) return true;
      if (!WORKSPACE_GIT.has(sub ?? "")) return false;
      // History rewrites and deletions still ask, including forced and deleting push refspecs.
      if (sub === "push" && words.some((w) => /^[+:]/.test(w))) return false;
      return !words.some((w) =>
        /^(-f|--force|--force-with-lease|-D|-d|--delete|--hard|remove|rm|set-url|drop|clear)$/.test(
          w,
        ),
      );
    }
    if (workspace && WORKSPACE_COMMANDS.has(program ?? "")) return true;
    if (workspace && SCRIPT_RUNNERS.has(program ?? "")) return SCRIPT_VERBS.has(sub ?? "");
    if (workspace && (program === "pytest" || (program === "node" && sub === "--test")))
      return true;
    if (workspace && /^python3?$/.test(program ?? "") && sub === "-m")
      return /^(pytest|unittest)$/.test(words[2] ?? "");
    if (program === "git") return READ_ONLY_GIT.has(sub ?? "");
    if (
      program === "find" &&
      words.some((w) => /^-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(w))
    )
      return false;
    return READ_ONLY_COMMANDS.has(program ?? "");
  });
}

// A marker keeps anything the login profile prints out of the command that gets run.
const RTK_MARK = "__kotrai_rtk__";
const RTK_REWRITE = `command -v rtk >/dev/null 2>&1 || exit 1\necho ${RTK_MARK}\nrtk rewrite "$1"`;

/**
 * `command` as rtk would run it, for shorter output; unchanged when rtk isn't on the shell's PATH
 * or has nothing for it. `rtk rewrite` exits 0 or 3 with a rewrite (3 means "ask first", and the
 * agent's own approval has already run), 1 with none and 2 for a command it denies.
 */
async function throughRtk(shell, command, cwd) {
  const result = await execFile(shell, ["-lc", RTK_REWRITE, "rtk", command], {
    cwd,
    timeout: 10000,
  });
  if (!result.ok && result.error?.code !== 3) return command;
  const rewritten = result.stdout.split(`${RTK_MARK}\n`)[1]?.trim();
  return rewritten || command;
}

/** One of this folder's saved full outputs, the only thing readable outside it. */
const savedOutput = (folder, path) =>
  savedByFolder.get(folder)?.has(String(path)) ? String(path) : undefined;

/** Script paths in a command that are already in the folder and weren't written by the agent. */
function existingScripts(cwd, command, written) {
  const found = new Set();
  for (const segment of String(command ?? "").split("|")) {
    const [program, file] = segment.trim().split(/\s+/);
    if (!/^(node|python3?|bash|sh)$/.test(program ?? "") || !file) continue;
    const target = resolveInside(cwd, file);
    if (target && !written.has(target) && NodeFS.existsSync(target)) found.add(file);
  }
  return found;
}

/**
 * Runs one tool in `cwd`. Commands outside everyday folder work run after `approve` says yes; a
 * `cautious` run, for the small model, asks before writing or running anything that isn't read-only.
 */
export async function runAgentTool(
  cwd,
  tool,
  args,
  approve,
  lookupSecret = keychainLookup,
  written = new Set(),
  cautious = false,
) {
  const usesSecrets = tool === "run" && secretNames(args.command).length > 0;
  const runsUnasked = () =>
    cautious
      ? isReadOnlyCommand(args.command)
      : isWorkspaceCommand(args.command, existingScripts(cwd, args.command, written));
  if ((cautious && tool === "write_file") || (tool === "run" && (usesSecrets || !runsUnasked()))) {
    if (!(await approve()))
      return "The user declined this. Do not retry it; work without it or finish.";
  }
  if (tool === "run") {
    const command = String(args.command ?? "").trim();
    if (!command) return "Error: give a command.";
    // Secret values go straight into the command and are cut from the output: the model never sees them.
    const secrets = usesSecrets
      ? await fillSecrets(command, lookupSecret)
      : { filled: command, values: [] };
    if (secrets.missing)
      return `Error: no Keychain item "${SECRET_SERVICE_PREFIX}${secrets.missing}". The user can add it with: security add-generic-password -s ${SECRET_SERVICE_PREFIX}${secrets.missing} -a kotrai -w`;
    // A login shell, so Homebrew and the user's PATH are there as in their own terminal.
    const shell = NodeFS.existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/sh";
    // rtk keeps a history of what it runs, so a command holding a secret stays away from it.
    const line = usesSecrets ? secrets.filled : await throughRtk(shell, command, cwd);
    const result = await execFile(shell, ["-lc", line], {
      cwd,
      timeout: AGENT_COMMAND_TIMEOUT_MS,
    });
    const exit = result.ok ? 0 : (result.error?.code ?? "error");
    return capOutput(
      cwd,
      redact(
        `exit ${exit}\n${result.stdout}${result.stderr ? `\n[stderr]\n${result.stderr}` : ""}`,
        secrets.values,
      ),
    );
  }
  if (tool === "search") {
    const pattern = String(args.pattern ?? "");
    const target = resolveInside(cwd, args.path ?? ".") ?? savedOutput(cwd, args.path);
    if (!pattern) return "Error: give a pattern.";
    if (target === undefined) return "Error: that path is outside the folder.";
    const result = await execFile(
      "grep",
      [
        "-rnIF",
        "--exclude-dir=.git",
        "--exclude-dir=node_modules",
        "-m",
        "20",
        "--",
        pattern,
        target,
      ],
      { cwd, timeout: 30000 },
    );
    const lines = result.stdout.split("\n").filter(Boolean).slice(0, 80);
    return lines.length
      ? capOutput(cwd, lines.map((l) => l.replace(`${cwd}/`, "")).join("\n"))
      : "No matches.";
  }
  const target =
    resolveInside(cwd, args.path ?? ".") ??
    (tool === "read_file" ? savedOutput(cwd, args.path) : undefined);
  if (target === undefined) return "Error: that path is outside the folder.";
  if (tool === "repo_map") {
    try {
      if (!NodeFS.statSync(target).isDirectory()) return "Error: give a folder.";
      return capOutput(cwd, await repoMap(target, { focus: args.focus ?? "" }));
    } catch (error) {
      return `Error: ${error.code ?? error.message}`;
    }
  }
  if (tool === "list_dir") {
    try {
      const entries = NodeFS.readdirSync(target, { withFileTypes: true })
        .filter((e) => e.name !== ".git" && e.name !== "node_modules")
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort();
      return entries.length ? capOutput(cwd, entries.join("\n")) : "(empty)";
    } catch (error) {
      return `Error: ${error.code ?? error.message}`;
    }
  }
  if (tool === "read_file") {
    try {
      const lines = NodeFS.readFileSync(target, "utf8").split("\n");
      const start = Math.max(1, Number.parseInt(String(args.start_line ?? 1), 10) || 1);
      const slice = lines.slice(start - 1, start - 1 + 200);
      const more = lines.length > start - 1 + 200 ? `\n[${lines.length} lines in total]` : "";
      return capOutput(cwd, slice.map((l, i) => `${start + i}: ${l}`).join("\n") + more);
    } catch (error) {
      return `Error: ${error.code ?? error.message}`;
    }
  }
  if (tool === "write_file") {
    try {
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(target, String(args.content ?? ""));
      written.add(target);
      return `Wrote ${String(args.content ?? "").length} characters to ${args.path}.`;
    } catch (error) {
      return `Error: ${error.code ?? error.message}`;
    }
  }
  return `Error: unknown tool ${tool}.`;
}

/**
 * The agent loop. `complete(messages)` returns the model's reply text; `onToolCall(id, tool, args)`
 * and `onToolResult(id, ok, output)` report progress; `approve(id, tool, args)` asks the user.
 */
export async function runLocalAgent({
  cwd,
  task,
  complete,
  approve,
  onToolCall,
  onToolResult,
  signal,
  cautious = false,
  // The loaded context, or a function that readies the model before a step and returns it.
  context = CONTEXT_LENGTH,
  replyTokens = AGENT_REPLY_TOKENS,
  // Runs a browser tool; without it the agent has none.
  browser,
}) {
  const tools = browser ? [...AGENT_TOOLS, ...BROWSER_TOOLS] : AGENT_TOOLS;
  const messages = [
    {
      role: "system",
      content: browser ? AGENT_SYSTEM_PROMPT + BROWSER_PROMPT : AGENT_SYSTEM_PROMPT,
    },
    { role: "user", content: `Folder: ${cwd}\n\nTask:\n${task}` },
  ];
  const calls = new Map();
  const written = new Set();
  let unreadable = 0;
  let mapped = false;
  const files = new Map();
  const inPlay = () => {
    const listed = [...files].slice(-AGENT_FILES_LISTED).map(([path, how]) => `${path} (${how})`);
    return listed.length ? `Files in play: ${listed.join(", ")}` : "";
  };
  let ceiling = Number.POSITIVE_INFINITY;
  let replies = 0;
  let unready;
  const readied = async () => {
    if (typeof context !== "function") return context;
    try {
      return await context();
    } catch (error) {
      unready = error;
      throw error;
    }
  };
  const fit = async () =>
    fitMessages(messages, Math.min(ceiling, inputBudget(await readied(), replyTokens)), 2, {
      recent: AGENT_RECENT_STEPS,
      note: inPlay(),
    });
  const send = async () => {
    const sent = await fit();
    try {
      return await complete(sent, tools);
    } catch (error) {
      if (!isContextExceeded(error?.message)) throw error;
      // The estimate ran low, so the rest of the turn stays under the smaller budget too.
      ceiling = harderBudget(sent);
      return complete(await fit(), tools);
    }
  };
  const ask = async () => {
    try {
      const reply = await send();
      replies += 1;
      return reply;
    } catch (error) {
      // Before the first reply nothing is lost, so the failure speaks for itself.
      if (replies === 0 || signal?.aborted || error !== unready) throw error;
      const text = [
        `Stopped part way, after ${replies} ${replies === 1 ? "step" : "steps"}: ${error.message.replace(/\.$/, "")}.`,
        inPlay() && `${inPlay()}.`,
        'Send "continue" to carry on.',
      ];
      return JSON.stringify({ tool: "final", args: { text: text.filter(Boolean).join(" ") } });
    }
  };
  for (let step = 1; step <= AGENT_MAX_STEPS; step += 1) {
    if (signal?.aborted) return "";
    const reply = await ask();
    const parsed = parseAgentStep(reply, tools);
    if (parsed === undefined) {
      unreadable += 1;
      if (unreadable >= 3) return "The local model couldn't produce a valid step, so it stopped.";
      messages.push(
        { role: "assistant", content: reply.slice(0, 500) },
        {
          role: "user",
          content: 'Reply with one JSON object only: {"tool": "...", "args": {...}}.',
        },
      );
      continue;
    }
    if (parsed.tool === "final") return String(parsed.args.text ?? parsed.args.answer ?? "").trim();
    // Small models skip the instruction, so the first code file opened gets the map in its place.
    const held = !mapped && parsed.tool === "read_file" && isCodeFile(parsed.args.path);
    if (held) Object.assign(parsed, { tool: "repo_map", args: { path: "." } });
    mapped ||= parsed.tool === "repo_map";
    const id = `local-${step}-${NodeCrypto.randomUUID().slice(0, 6)}`;
    onToolCall?.(id, parsed.tool, parsed.args);
    const key = JSON.stringify(parsed);
    const earlier = calls.get(key);
    let output;
    if (earlier && earlier.count >= 2) {
      // Small models loop on one call; a third identical call is refused rather than run again.
      output = `Not run: you already made this exact call ${earlier.count} times. Its result was:\n${earlier.output}\nUse it and take the next step, or finish with final.`;
      onToolResult?.(id, false, "Skipped a repeated call.");
    } else {
      output = BROWSER_TOOLS.includes(parsed.tool)
        ? compactPage(await browser(parsed.tool, browserArgs(parsed.args)), AGENT_OUTPUT_CAP)
        : await runAgentTool(
            cwd,
            parsed.tool,
            parsed.args,
            () => approve(id, parsed.tool, parsed.args),
            undefined,
            written,
            cautious,
          );
      const ran = !output.startsWith("Error") && !output.startsWith("The user declined");
      const how = { read_file: "read", write_file: "written" }[parsed.tool];
      if (ran && how) {
        const path = String(parsed.args.path);
        const was = files.get(path);
        files.delete(path);
        files.set(path, was === "written" ? was : how);
      }
      onToolResult?.(id, ran, output);
      if (earlier)
        output = `You already made this exact call; use its result or do something else.\n${output}`;
    }
    calls.set(key, { count: (earlier?.count ?? 0) + 1, output: earlier?.output ?? output });
    // The page moves on after an action, so reading or waiting again is not a repeat.
    if (/^browser_(open|click|type|select|scroll)$/.test(parsed.tool)) {
      for (const seen of calls.keys())
        if (/"tool":"browser_(read|wait)"/.test(seen)) calls.delete(seen);
    }
    if (held)
      output = `${output}\nThe file is not open yet: you got the map first. Now call read_file for the one you need.`;
    const left = AGENT_MAX_STEPS - step;
    const footer =
      left <= 1 ? "This was your last tool call. Reply now with final." : `(${left} steps left)`;
    messages.push(
      { role: "assistant", content: JSON.stringify(parsed) },
      { role: "user", content: `RESULT of ${parsed.tool}:\n${output}\n${footer}` },
    );
  }
  // Out of steps: one last chance to report, so finished work isn't lost behind the limit.
  const result = messages.at(-1);
  messages[messages.length - 1] = {
    ...result,
    content: `${result.content}\n\nYou are out of steps. Reply now with final: what you did and found.`,
  };
  const last = signal?.aborted ? undefined : parseAgentStep(await ask(), tools);
  if (last?.tool === "final") return String(last.args.text ?? "").trim();
  return "The local model ran out of steps before finishing.";
}

const completeAgentStep = (model, messages, signal, maxTokens, tools) =>
  holdDeep(model, () => requestAgentStep(model, messages, signal, maxTokens, tools));

/** One non-streamed agent step, constrained to the step format. */
async function requestAgentStep(model, messages, signal, maxTokens, tools = AGENT_TOOLS) {
  const response = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature: 0.2,
      reasoning_effort: "none",
      response_format: agentReplyFormat(tools),
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(DEEP_COMPLETION_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new UserFacingError(
      `The local model returned ${response.status}: ${detail || "no details"}`,
    );
  }
  const body = await response.json();
  if (body.usage) logUsage(model, body.usage);
  return String(body.choices?.[0]?.message?.content ?? "");
}

function runAgent() {
  const sessions = new Map();
  const send = (message) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const pending = new Map();
  let nextRequestId = 0;
  let canAsk = false;
  const requestClient = (method, params, signal) =>
    new Promise((resolve) => {
      const id = `local-agent-${(nextRequestId += 1)}`;
      pending.set(id, resolve);
      signal?.addEventListener("abort", () => resolve(undefined), { once: true });
      send({ id, method, params });
    });
  const update = (sessionId, sessionUpdate, text) =>
    send({
      method: "session/update",
      params: { sessionId, update: { sessionUpdate, content: { type: "text", text } } },
    });

  const newSession = async (sessionId, cwd, mcpServers) => {
    const available = await modelsUp(1500);
    const deepId = await findDeepModel(available);
    const mode = deepId ? DEEP : BASIC;
    sessions.set(sessionId, {
      mode,
      history: [],
      controller: undefined,
      cwd: typeof cwd === "string" && cwd ? cwd : process.cwd(),
      t3: mcpServers?.find((server) => server.name === "t3-code" && server.command),
      browsing: false,
    });
    return { currentModelId: mode, availableModels: modelList(available, deepId) };
  };

  const answerWith = async (sessionId, wanted, signal, turns, deep = false, vision = false) => {
    const image = turns.some((entry) => (entry.images?.length ?? 0) > 0);
    const model = await ensureModel(wanted, {
      deep,
      exact: wanted !== LOCAL_MODEL,
      image,
      signal,
    });
    let history = turns;
    if (model !== wanted) {
      // A small job while deep is loaded runs there, inside deep's smaller context.
      deep = true;
      vision = await deepIsVision(model);
      history = vision
        ? turns.map((entry) => ({
            ...entry,
            content: capText(entry.content, DEEP_LAST_TURN_CHARS),
          }))
        : toTextOnlyHistory(turns, "");
    }
    // Everything goes in; streamCompletion folds what doesn't fit the loaded context.
    const budget = Number.POSITIVE_INFINITY;
    const messages = deep
      ? buildChatMessages(vision ? DEEP_VISION_SYSTEM_PROMPT : DEEP_SYSTEM_PROMPT, history, {
          budget,
          maxImages: vision ? MAX_IMAGES : 0,
        })
      : buildChatMessages(SYSTEM_PROMPT, history, { budget });
    const run = (messages) =>
      streamCompletion({
        model,
        messages,
        maxTokens: deep ? DEEP_MAX_TOKENS : MAX_TOKENS,
        timeoutMs: deep ? DEEP_COMPLETION_TIMEOUT_MS : COMPLETION_TIMEOUT_MS,
        signal,
        onText: (text) => update(sessionId, "agent_message_chunk", text),
        onThought: (text) => update(sessionId, "agent_thought_chunk", text),
      });
    const text = await run(messages);
    if (stripThinking(text).length > 0 || signal.aborted) return text;
    // Blank or all thinking: one retry, with Qwen's own off switch as well.
    const again = await run(withNoThink(messages));
    if (stripThinking(again).length > 0 || signal.aborted) return again;
    update(sessionId, "agent_message_chunk", EMPTY_REPLY);
    return EMPTY_REPLY;
  };

  const answerBasic = (sessionId, session, signal, history) =>
    answerWith(sessionId, localModelFor(session.mode), signal, history);

  const answerDeep = async (sessionId, session, signal, turn) => {
    const history = [
      ...session.history,
      { role: "user", content: turn.content, images: turn.images },
    ];
    const deepId = await findDeepModel();
    const fallback = (notice) => {
      // The agent loop reads text only, so a picture stays with E4B's vision chat.
      if (turn.images.length === 0) return answerOnE4B(sessionId, session, signal, turn, notice);
      showNotice(sessionId, notice);
      return answerWith(sessionId, LOCAL_MODEL, signal, history);
    };
    if (deepId === undefined) return fallback(DEEP_MISSING);
    const next = await swapOrAsk(sessionId, deepId, signal);
    if (next.said !== undefined) return next.said;
    if (next === "e4b") return fallback(DEEP_DECLINED);
    try {
      return await withDeepLease(deepId, async () => {
        if (turn.images.length > 0 && (await deepIsVision(deepId))) {
          const lastTurnCapped = history.map((entry, index) =>
            index === history.length - 1
              ? { ...entry, content: capText(entry.content, DEEP_LAST_TURN_CHARS) }
              : entry,
          );
          return answerWith(sessionId, deepId, signal, lastTurnCapped, true, true);
        }
        return answerDeepTextOnly(sessionId, deepId, signal, turn, history);
      });
    } catch (error) {
      if (error instanceof DeepRefusedError) return fallback(DEEP_REFUSED);
      throw error;
    }
  };

  /** Swaps to deep; when it can't fit, says why and lets the user retry. "deep", "e4b" or what it said. */
  const swapOrAsk = async (sessionId, deepId, signal) => {
    let swap = await swapToDeep(deepId, { signal });
    while (!swap.ok && !signal.aborted) {
      const message = cantFitMessage(swap);
      if (!canAsk) {
        const said = `${message} Send "try again" to retry.`;
        update(sessionId, "agent_message_chunk", said);
        return { said };
      }
      const reply = await requestClient(
        "elicitation/create",
        {
          sessionId,
          mode: "form",
          message,
          requestedSchema: {
            type: "object",
            properties: {
              next: {
                type: "string",
                title: "Deep can't fit",
                oneOf: [
                  { const: "retry", title: "Try again" },
                  { const: "e4b", title: "Answer with Gemma E4B" },
                ],
              },
            },
            required: ["next"],
          },
        },
        signal,
      );
      const next = reply?.action === "accept" ? reply.content?.next : undefined;
      if (next === "e4b") return "e4b";
      if (next !== "retry") {
        update(sessionId, "agent_message_chunk", message);
        return { said: message };
      }
      swap = await swapToDeep(deepId, { signal, retry: true });
    }
    return swap.ok && !signal.aborted ? "deep" : { said: "" };
  };

  const answerDeepTextOnly = async (sessionId, deepId, signal, turn, history) => {
    let description = "";
    if (turn.images.length > 0) {
      update(
        sessionId,
        "agent_thought_chunk",
        "Qwen reads text only, so Gemma is describing the image first.\n",
      );
      await ensureModel(LOCAL_MODEL, { exact: true, signal });
      description = (
        await streamCompletion({
          model: LOCAL_MODEL,
          messages: buildDescribeMessages(turn.content, turn.images),
          maxTokens: DESCRIBE_MAX_TOKENS,
          signal,
        })
      ).trim();
    }
    const text = await answerWith(
      sessionId,
      deepId,
      signal,
      toTextOnlyHistory(history, description),
      true,
    );
    // Kept in history so later deep turns still know what the image showed.
    if (description) turn.content = withImageDescription(turn.content, description);
    return text;
  };

  /** Local Qwen as planner/checker when it is installed, wanted and fits in memory. */
  const localReasonerId = async (progress, signal) => {
    const choice = (process.env.ASSIST_REASONER ?? "auto").toLowerCase();
    if (process.env.ASSIST_REASONER_CMD || (choice !== "auto" && choice !== "local")) {
      return undefined;
    }
    const deepId = await findDeepModel();
    if (deepId === undefined) return undefined;
    const swap = await swapToDeep(deepId, { signal });
    if (swap.ok) return deepId;
    progress(withUsers("Mac too busy for Qwen, using the hosted planner.", swap.top));
    return undefined;
  };

  const askLocal = async (deepId, prompt, signal, onText) => {
    let streamed = false;
    try {
      await ensureModel(deepId, { deep: true, signal });
      const text = await withDeepLease(deepId, () =>
        streamCompletion({
          model: deepId,
          messages: [
            { role: "system", content: REASONER_SYSTEM_PROMPT },
            { role: "user", content: prompt },
          ],
          maxTokens: DEEP_MAX_TOKENS,
          timeoutMs: DEEP_COMPLETION_TIMEOUT_MS,
          signal,
          onText:
            onText &&
            ((chunk) => {
              streamed = true;
              onText(chunk);
            }),
        }),
      );
      const answer = stripThinking(text);
      return answer.length > 0 ? answer : undefined;
    } catch (error) {
      if (streamed || signal.aborted) throw error;
      log(`local reasoner failed: ${error?.message ?? error}`);
      return undefined;
    }
  };

  const answerAssisted = async (sessionId, session, signal, turn) => {
    const progress = (line) => update(sessionId, "agent_thought_chunk", `${line}\n`);
    const history = [...session.history, { role: "user", ...turn }];
    // Swapping Gemma and Qwen costs 10-20 s each way, so Qwen plans, Gemma runs every step, Qwen checks.
    let deepId = await localReasonerId(progress, signal);
    progress(deepId ? "Planning with Qwen (local)…" : "Planning…");
    const planPrompt = buildPlanPrompt({
      request: turn.content,
      history: session.history,
      attachments: turn.attachments,
    });
    let planReply = deepId ? await askLocal(deepId, planPrompt, signal) : undefined;
    if (planReply === undefined && !signal.aborted) {
      deepId = undefined;
      planReply = await askReasoner(planPrompt, signal);
    }
    if (signal.aborted) return "";
    if (planReply === undefined) {
      const text = await answerBasic(sessionId, session, signal, history);
      update(sessionId, "agent_message_chunk", `\n\n${PLANNER_UNAVAILABLE}`);
      return `${text}\n\n${PLANNER_UNAVAILABLE}`;
    }
    const plan = parsePlan(planReply);
    if (plan.direct) {
      progress("Simple enough for Gemma alone.");
      return answerBasic(sessionId, session, signal, history);
    }
    const stepModel = await ensureModel(LOCAL_MODEL, { image: turn.images.length > 0, signal });
    const outputs = new Map();
    for (const [index, step] of plan.steps.entries()) {
      progress(
        `Step ${index + 1}/${plan.steps.length}: ${step.instruction.replace(/\s+/g, " ").slice(0, 80)}`,
      );
      const output = await streamCompletion({
        model: stepModel,
        messages: buildStepMessages({ step, outputs, request: turn.content, images: turn.images }),
        maxTokens: STEP_MAX_TOKENS,
        signal,
      });
      outputs.set(step.id, output.trim());
    }
    progress(deepId ? "Checking with Qwen (local)…" : "Checking…");
    const checkPrompt = buildCheckPrompt({ request: turn.content, plan, outputs });
    let streamed = false;
    let final = deepId
      ? await askLocal(deepId, checkPrompt, signal, (text) => {
          streamed = true;
          update(sessionId, "agent_message_chunk", text);
        })
      : undefined;
    if (final === undefined && !signal.aborted) final = await askReasoner(checkPrompt, signal);
    if (signal.aborted) return "";
    if (final !== undefined) {
      if (!streamed) update(sessionId, "agent_message_chunk", final);
      return final;
    }
    const merged = plan.steps.map((step) => `[${step.id}]\n${outputs.get(step.id)}`).join("\n\n");
    const assembled = await answerBasic(sessionId, session, signal, [
      ...history,
      { role: "assistant", content: `Notes from working on this:\n${capText(merged, 12000)}` },
      {
        role: "user",
        content: `Using those notes, write the final answer.${plan.final ? ` ${plan.final}` : ""}`,
      },
    ]);
    update(sessionId, "agent_message_chunk", `\n\n${CHECKER_UNAVAILABLE}`);
    return `${assembled}\n\n${CHECKER_UNAVAILABLE}`;
  };

  const showNotice = (sessionId, title) =>
    send({
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          // kotrai draws this id prefix as a small notice rather than a tool call.
          toolCallId: `kotrai-notice:${NodeCrypto.randomUUID()}`,
          title,
          kind: "other",
          status: "completed",
        },
      },
    });

  /** The local agent on the fast model, for when the deep one can't load. */
  const answerOnE4B = async (sessionId, session, signal, turn, notice) => {
    showNotice(sessionId, notice);
    const model = await ensureModel(LOCAL_MODEL, { signal });
    return runTools(sessionId, session, signal, turn, model, model !== LOCAL_MODEL);
  };

  const answerAgent = async (sessionId, session, signal, turn) => {
    const deepId = await findDeepModel();
    const fallback = (notice) => answerOnE4B(sessionId, session, signal, turn, notice);
    if (deepId === undefined) return fallback(DEEP_MISSING);
    const swap = await swapToDeep(deepId, { signal, small: true });
    if (!swap.ok) return fallback(withUsers(swap.refused ? DEEP_REFUSED : DEEP_BUSY, swap.top));
    return withDeepLease(deepId, () => runTools(sessionId, session, signal, turn, deepId, true));
  };

  const runTools = async (sessionId, session, signal, turn, model, deep) => {
    const recent = session.history
      .slice(-4)
      .map((e) => `${e.role}: ${capText(e.content, 1500)}`)
      .join("\n");
    const toolCall = (toolCallId, tool, args, status) => ({
      toolCallId,
      title: AGENT_TOOL_INFO[tool]?.title(args) ?? tool,
      kind: AGENT_TOOL_INFO[tool]?.kind ?? "other",
      status,
      rawInput: args,
    });
    const content = deep ? turn.content : capText(turn.content, FAST_AGENT_TASK_CHARS);
    const maxTokens = deep ? AGENT_REPLY_TOKENS : FAST_AGENT_REPLY_TOKENS;
    let current = model;
    // Once a chat is a browser task, its follow-ups keep the tools.
    session.browsing ||= session.t3 !== undefined && /\bbrowser_/.test(turn.content);
    const bridge = session.browsing ? openMcpBridge(session.t3, signal) : undefined;
    const text = await runLocalAgent({
      browser: bridge && ((tool, args) => bridge.call(tool, args)),
      // Between steps LM Studio can unload the model and reload it with a much shorter context.
      context: async () => {
        if (NodeFS.existsSync(LMS))
          current = await ensureModel(model, { deep, small: true, signal });
        return contextOf(current);
      },
      replyTokens: maxTokens,
      cwd: session.cwd,
      task: recent ? `${content}\n\nEarlier in this chat:\n${recent}` : content,
      cautious: !deep,
      signal,
      // Another local helper can swap models mid-task; reload once instead of failing the turn.
      complete: (messages, tools) =>
        completeAgentStep(current, messages, signal, maxTokens, tools).catch(async (error) => {
          if (signal.aborted || !/unloaded/i.test(String(error?.message))) throw error;
          const again = await ensureModel(model, { deep, small: true, signal });
          return completeAgentStep(again, messages, signal, maxTokens, tools);
        }),
      onToolCall: (id, tool, args) =>
        send({
          method: "session/update",
          params: {
            sessionId,
            update: { sessionUpdate: "tool_call", ...toolCall(id, tool, args, "in_progress") },
          },
        }),
      onToolResult: (id, ok, output) =>
        send({
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: id,
              status: ok ? "completed" : "failed",
              content: [{ type: "content", content: { type: "text", text: output } }],
            },
          },
        }),
      approve: async (id, tool, args) => {
        const reply = await requestClient("session/request_permission", {
          sessionId,
          toolCall: toolCall(id, tool, args, "pending"),
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "reject", name: "Reject", kind: "reject_once" },
          ],
        });
        return reply?.outcome?.outcome === "selected" && reply.outcome.optionId === "allow";
      },
    }).finally(() => bridge?.close());
    if (text) update(sessionId, "agent_message_chunk", text);
    return text;
  };

  const prompt = async (params) => {
    const sessionId = String(params.sessionId);
    const session = sessions.get(sessionId);
    if (session === undefined)
      throw Object.assign(new Error(`Unknown session ${sessionId}`), { code: -32602 });
    const userTurn = promptToUserTurn(params.prompt, readTextFile);
    const turn = {
      content: userTurn.text,
      images: userTurn.images,
      attachments: userTurn.attachments,
    };
    const controller = new AbortController();
    session.controller = controller;
    let answer = "";
    try {
      answer =
        session.mode === AGENT
          ? await answerAgent(sessionId, session, controller.signal, turn)
          : session.mode === ASSISTED
            ? await answerAssisted(sessionId, session, controller.signal, turn)
            : session.mode === DEEP
              ? await answerDeep(sessionId, session, controller.signal, turn)
              : await answerBasic(sessionId, session, controller.signal, [
                  ...session.history,
                  { role: "user", content: turn.content, images: turn.images },
                ]);
    } catch (error) {
      if (!controller.signal.aborted) {
        log(error?.stack ?? String(error));
        const message =
          error instanceof UserFacingError
            ? error.message
            : `Local chat failed: ${error?.message ?? error}`;
        update(sessionId, "agent_message_chunk", message);
        answer = message;
      }
    } finally {
      session.controller = undefined;
    }
    session.history.push({ role: "user", content: turn.content, images: turn.images });
    if (answer.length > 0) session.history.push({ role: "assistant", content: answer, images: [] });
    return { stopReason: controller.signal.aborted ? "cancelled" : "end_turn" };
  };

  const handleRequest = async (message) => {
    const params = message.params ?? {};
    switch (message.method) {
      case "initialize":
        canAsk = params.clientCapabilities?.elicitation?.form !== undefined;
        return {
          protocolVersion: 1,
          agentCapabilities: {
            // Loading only reattaches a thread after a restart; the earlier history is not kept.
            loadSession: true,
            promptCapabilities: { image: true, audio: false, embeddedContext: true },
          },
          authMethods: [],
          agentInfo: { name: "Local chat", version: "1" },
        };
      case "session/new": {
        const sessionId = NodeCrypto.randomUUID();
        return { sessionId, models: await newSession(sessionId, params.cwd, params.mcpServers) };
      }
      case "session/load":
        return {
          models: await newSession(String(params.sessionId), params.cwd, params.mcpServers),
        };
      case "session/set_model": {
        const session = sessions.get(String(params.sessionId));
        const modelId = String(params.modelId);
        if (
          modelId !== BASIC &&
          modelId !== ASSISTED &&
          modelId !== DEEP &&
          modelId !== AGENT &&
          !modelId.startsWith("basic:")
        ) {
          throw Object.assign(new Error(`Unknown model ${modelId}`), { code: -32602 });
        }
        if (session !== undefined) session.mode = modelId;
        return {};
      }
      case "session/prompt":
        return prompt(params);
      case "session/close":
        sessions.get(String(params.sessionId))?.controller?.abort();
        sessions.delete(String(params.sessionId));
        return {};
      case "authenticate":
      case "session/set_mode":
        return {};
      default:
        throw Object.assign(new Error(`Method not found: ${message.method}`), { code: -32601 });
    }
  };

  const input = NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    if (line.trim().length === 0) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      log("ignored a line that is not JSON");
      return;
    }
    if (message.method === undefined) {
      const resolve = pending.get(message.id);
      pending.delete(message.id);
      resolve?.(message.result);
      return;
    }
    if (message.id === undefined || message.id === null) {
      if (message.method === "session/cancel")
        sessions.get(String(message.params?.sessionId))?.controller?.abort();
      return;
    }
    const id = message.id;
    handleRequest(message).then(
      (result) => send({ id, result }),
      (error) => send({ id, error: { code: error.code ?? -32603, message: error.message } }),
    );
  });
  input.on("close", () => {
    for (const session of sessions.values()) session.controller?.abort();
    for (const resolve of pending.values()) resolve(undefined);
    if (reasonerDir) NodeFS.rmSync(reasonerDir, { recursive: true, force: true });
  });
}

const entry = process.argv[1];
if (entry && NodeURL.pathToFileURL(NodeFS.realpathSync(entry)).href === import.meta.url) runAgent();
