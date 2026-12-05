// @effect-diagnostics nodeBuiltinImport:off - a short build-and-copy script with no Effect runtime.
/**
 * `vp run extension:setup`: builds the extension, puts it in ~/kotrai-extension and copies a
 * pairing link for the running kotrai. macOS only.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { PAIRING_SCOPES } from "../src/pairingScopes.ts";
import { hasExtensionPairing, localhostPairingLink, remainingSteps } from "./setupPlan.ts";

const { values } = NodeUtil.parseArgs({
  options: { repair: { type: "boolean", default: false }, "base-dir": { type: "string" } },
});

const root = NodePath.resolve(import.meta.dirname, "../../..");
const dist = NodePath.join(root, "apps/extension/dist");
const folder = NodePath.join(NodeOS.homedir(), "kotrai-extension");
const baseDir = NodePath.resolve(
  values["base-dir"] ?? (process.env.T3CODE_HOME || NodePath.join(NodeOS.homedir(), ".t3")),
);

const extensionName = (directory: string) => {
  try {
    const manifest = NodeFS.readFileSync(NodePath.join(directory, "manifest.json"), "utf8");
    return (JSON.parse(manifest) as { name?: string }).name;
  } catch {
    return undefined;
  }
};

/** Swaps the new build in whole, so Chrome never reads a half-copied folder. */
const install = () => {
  const installed = NodeFS.existsSync(folder) && NodeFS.readdirSync(folder).length > 0;
  if (installed && extensionName(folder) !== extensionName(dist)) {
    throw new Error(`${folder} holds something other than the extension. Move it and run again.`);
  }
  const staging = NodeFS.mkdtempSync(`${folder}.new-`);
  NodeFS.cpSync(dist, staging, { recursive: true });
  const old = `${staging}.old`;
  if (NodeFS.existsSync(folder)) NodeFS.renameSync(folder, old);
  NodeFS.renameSync(staging, folder);
  NodeFS.rmSync(old, { recursive: true, force: true });
  return installed;
};

/** Asks the server itself: after a reboot, a stale runtime file's PID can belong to anything. */
const serverIsRunning = async () => {
  try {
    const state = NodeFS.readFileSync(
      NodePath.join(baseDir, "userdata/server-runtime.json"),
      "utf8",
    );
    const { origin } = JSON.parse(state) as { origin: string };
    const response = await fetch(new URL("/.well-known/t3/environment", origin), {
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok;
  } catch {
    return false;
  }
};

const cli = (...args: ReadonlyArray<string>) => {
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [NodePath.join(root, "apps/server/src/bin.ts"), ...args, "--base-dir", baseDir],
    { encoding: "utf8" },
  );
  if (result.status === 0) return result.stdout;
  // Once `pair` has printed its link, its output holds the token in several forms.
  const output = result.stdout.includes("Pairing URL:") ? "" : result.stdout;
  throw new Error(`\`${args[0]}\` failed:\n${`${output}${result.stderr}`.trim()}`);
};

/** Copies a new link unless the extension already has a pairing. The link is never printed. */
const pairing = async (installed: boolean) => {
  // Also keeps this checkout from migrating the database of a kotrai that is closed.
  if (!(await serverIsRunning())) {
    throw new Error(`kotrai isn't running for ${baseDir}. Open it and run this again.`);
  }
  const paired = hasExtensionPairing(cli("auth", "session", "list", "--json"));
  // A folder made just now is a new extension to Chrome, whatever was paired before.
  if (paired && installed && !values.repair) return { paired, linkCopied: false };
  const scopes = PAIRING_SCOPES.flatMap((scope) => ["--scope", scope]);
  const link = localhostPairingLink(
    cli("pair", "--ttl", "15m", "--label", "kotrai Chrome extension", ...scopes),
  );
  if (link === null) throw new Error("`pair` printed no pairing URL.");
  NodeChildProcess.execFileSync("pbcopy", { input: link });
  return { paired, linkCopied: true };
};

// oxlint-disable-next-line t3code/no-global-process-runtime -- no Effect runtime to inject it into
if (process.platform !== "darwin") {
  throw new Error("This setup is for macOS. Follow the manual steps in apps/extension/README.md.");
}
NodeChildProcess.execFileSync("vp", ["run", "--filter", "@t3tools/extension", "build"], {
  cwd: root,
  stdio: "inherit",
});
const installed = install();
console.log(`\n${installed ? "Updated" : "Created"} ${folder}`);

let state = { paired: false, linkCopied: false };
try {
  state = await pairing(installed);
  console.log(
    state.linkCopied
      ? "A pairing link is on your clipboard. It works once, for 15 minutes."
      : "Already paired, so no new link. If the panel asks you to pair, run again with --repair.",
  );
} catch (error) {
  process.exitCode = 1;
  console.error(`No pairing link: ${error instanceof Error ? error.message : String(error)}`);
}

if (
  NodeChildProcess.spawnSync("open", ["-a", "Google Chrome", "chrome://extensions"]).status !== 0
) {
  console.log("Could not open Chrome. Open chrome://extensions yourself.");
}
const steps = remainingSteps({ installed, ...state, folder: "~/kotrai-extension" });
console.log(`\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`);
