// An outline of a folder's code for the local agent, in the manner of aider's repo map: the files
// the rest of the code leans on come first, each with its main definitions.
// Plain JavaScript beside local-chat-acp.mjs, which a copy of runs from outside the repository.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// About 1,500 tokens, and under the agent's cap on a tool result.
const MAP_CHARS = 5800;
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 200_000;
const SYMBOLS_PER_FILE = 8;
const SKIPPED = /(^|\/)(\.[^/]+|node_modules|vendor|third_party|dist|build|target|__pycache__)\//;

const SCRIPT = [
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/,
  /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  /^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*(?:=>|\($)/,
];
const PYTHON = [/^(?: {4})?(?:async\s+)?(?:def|class)\s+(\w+)/];
const GO = [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/];
const RUST = [
  /^(?: {4})?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|mod)\s+(\w+)/,
];
const TYPED = [
  /^(?: {4})?(?:(?:public|private|protected|internal|open|final|static|abstract|override)\s+)*(?:class|interface|enum|struct|protocol|record|fun|func)\s+(\w+)/,
];
const RUBY = [/^\s*(?:def|class|module)\s+(?:self\.)?(\w+)/];
const C = [/^(?:struct|class|enum)\s+(\w+)/, /^[A-Za-z_][\w \t*&:<>,]*[ \t*&](\w+)\([^;]*$/];
const SHELL = [/^(?:function\s+)?([\w-]+)\s*\(\)/];

const PATTERNS = {
  ".js": SCRIPT,
  ".jsx": SCRIPT,
  ".mjs": SCRIPT,
  ".cjs": SCRIPT,
  ".ts": SCRIPT,
  ".tsx": SCRIPT,
  ".py": PYTHON,
  ".go": GO,
  ".rs": RUST,
  ".java": TYPED,
  ".kt": TYPED,
  ".swift": TYPED,
  ".cs": TYPED,
  ".rb": RUBY,
  ".c": C,
  ".h": C,
  ".cc": C,
  ".cpp": C,
  ".hpp": C,
  ".sh": SHELL,
};

export const isCodeFile = (path) => PATTERNS[NodePath.extname(String(path ?? ""))] !== undefined;

function walk(root, relative = "", found = []) {
  let entries;
  try {
    entries = NodeFS.readdirSync(NodePath.join(root, relative), { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (found.length >= MAX_FILES * 4) break;
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIPPED.test(`${path}/`)) walk(root, path, found);
    } else if (entry.isFile()) found.push(path);
  }
  return found;
}

/** The folder's files, leaving out what git ignores when it is a repository. */
const listFiles = (root) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: root, timeout: 30000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => resolve(error ? walk(root) : stdout.split("\0").filter(Boolean)),
    );
  });

function readSource(root, path) {
  const patterns = PATTERNS[NodePath.extname(path)];
  let text;
  try {
    const file = NodePath.join(root, path);
    // A link, the file or a folder above it, may point outside the folder.
    if (!NodeFS.realpathSync(file).startsWith(NodeFS.realpathSync(root) + NodePath.sep))
      return undefined;
    const stat = NodeFS.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
    text = NodeFS.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  const symbols = [];
  for (const [index, line] of text.split("\n").entries()) {
    for (const pattern of patterns) {
      const name = pattern.exec(line)?.[1];
      if (!name) continue;
      const signature = line
        .trimEnd()
        .replace(/\s*[{(=:]+$/, "")
        .slice(0, 100);
      symbols.push({ name, line: index + 1, signature });
      break;
    }
  }
  // In a module with exports, the rest is private: other files naming it mean something else.
  const exporting = patterns === SCRIPT && symbols.some((s) => s.signature.startsWith("export"));
  const shared = exporting ? symbols.filter((s) => s.signature.startsWith("export")) : symbols;
  return { path, symbols, shared, words: new Set(text.match(/[A-Za-z_$][\w$]{3,}/g)) };
}

/** PageRank over "this file names something that one defines". Also counts each name's users. */
function rank(files) {
  const definers = new Map();
  for (const file of files)
    for (const { name } of file.shared)
      definers.set(name, (definers.get(name) ?? new Set()).add(file));
  const users = new Map();
  const links = files.map((file) => {
    const out = new Map();
    for (const word of file.words) {
      const owners = definers.get(word);
      // A name defined all over says nothing about which file is meant.
      if (!owners || owners.has(file) || owners.size > 5) continue;
      // A plain short word such as "type" or "click" is mostly coincidence.
      const share = (/.[A-Z_]/.test(word) || word.length > 8 ? 1 : 0.05) / owners.size;
      users.set(word, (users.get(word) ?? 0) + share);
      for (const owner of owners) out.set(owner, (out.get(owner) ?? 0) + share);
    }
    return { out, total: [...out.values()].reduce((sum, weight) => sum + weight, 0) };
  });
  let scores = new Map(files.map((file) => [file, 1]));
  for (let round = 0; round < 20; round += 1) {
    const next = new Map(files.map((file) => [file, 0.15]));
    for (const [index, file] of files.entries()) {
      const { out, total } = links[index];
      for (const [owner, weight] of out)
        next.set(owner, next.get(owner) + (0.85 * scores.get(file) * weight) / total);
    }
    scores = next;
  }
  return { scores, users };
}

/**
 * The ranked outline of the code under `root`, within `maxChars`. Words in `focus` pull the files
 * and definitions that mention them to the top.
 */
export async function repoMap(root, { focus = "", maxChars = MAP_CHARS } = {}) {
  const all = (await listFiles(root)).filter((path) => !SKIPPED.test(path));
  const code = all
    .filter((path) => PATTERNS[NodePath.extname(path)])
    // A huge repository keeps its shallowest files.
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
    .slice(0, MAX_FILES);
  const files = code.map((path) => readSource(root, path)).filter((file) => file?.symbols.length);
  if (files.length === 0) {
    const names = all.slice(0, 100).join("\n").slice(0, maxChars);
    return names ? `No code definitions found. Files:\n${names}` : "(empty)";
  }
  const { scores, users } = rank(files);
  const wanted = String(focus)
    .toLowerCase()
    .split(/[^a-z0-9_$]+/)
    .filter((word) => word.length > 2);
  const matches = (text) => wanted.filter((word) => text.toLowerCase().includes(word));
  const found = new Map(
    files.map((file) => [
      file,
      matches(`${file.path} ${file.symbols.map((symbol) => symbol.name).join(" ")}`),
    ]),
  );
  // A word most files match tells little, so rarer focus words count for more.
  const rarity = new Map(
    wanted.map((word) => [
      word,
      Math.log(1 + files.length / (1 + files.filter((f) => found.get(f).includes(word)).length)),
    ]),
  );
  const hit = (file) => found.get(file).reduce((sum, word) => sum + rarity.get(word), 0);
  const ranked = files
    .map((file) => ({ file, hit: hit(file), score: scores.get(file) }))
    .sort((a, b) => b.hit - a.hit || b.score - a.score || a.file.path.localeCompare(b.file.path));
  const blocks = [];
  let used = 0;
  for (const { file } of ranked) {
    const main = file.symbols
      .map((symbol) => ({
        symbol,
        weight: matches(symbol.name).length * 1000 + (users.get(symbol.name) ?? 0),
      }))
      .sort((a, b) => b.weight - a.weight || a.symbol.line - b.symbol.line)
      .slice(0, SYMBOLS_PER_FILE)
      .map(({ symbol }) => symbol)
      .sort((a, b) => a.line - b.line);
    const block = [
      file.path,
      ...main.map((symbol) => `  ${symbol.line}: ${symbol.signature.trim()}`),
    ].join("\n");
    if (used + block.length + 1 > maxChars - 60) break;
    blocks.push(block);
    used += block.length + 1;
  }
  const left = files.length - blocks.length;
  if (left > 0) blocks.push(`(${left} more files; give focus words or a subfolder to see others)`);
  return blocks.join("\n");
}
