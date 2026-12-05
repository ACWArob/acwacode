/** "Suggest lanes": one row per site a big task mentions, for the user to edit. */
import { parseOwnedEntry } from "@t3tools/shared/browserOwnership";

export interface LaneSuggestion {
  readonly name: string;
  readonly instructions: string;
  readonly owns: ReadonlyArray<string>;
}

const SITE =
  /\b(?:https?:\/\/[^\s<>"')\]]+|localhost(?::\d+)?(?:\/[^\s<>"')\]]*)?|(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ai|dev|app|co|us|uk|de|fr|ca|ma|info|jobs)\b(?:\/[^\s<>"')\]]*)?)/gi;

/** What a lane owns for a mentioned address: the site, or on localhost the page itself. */
const ownedBy = (address: string) => {
  const trimmed = address.replace(/[.,;:!?]+$/, "");
  const site = parseOwnedEntry(trimmed);
  if (site === null) return null;
  const port = site.port === null ? "" : `:${site.port}`;
  const path = site.host === "localhost" && site.path.length > 0 ? `/${site.path.join("/")}` : "";
  return `${site.host}${port}${path}`;
};

export function suggestLanes(task: string): Array<LaneSuggestion> {
  const parts = task
    .split(/\n+|(?<=[.;!?])\s+|\bthen\b/i)
    .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  const lanes = new Map<string, { instructions: Array<string>; owns: Array<string> }>();
  const loose: Array<string> = [];
  let current: string | undefined;
  for (const part of parts) {
    const sites = [
      ...new Set((part.match(SITE) ?? []).map(ownedBy).filter((site) => site !== null)),
    ];
    // A sentence naming no site carries on from the one before it.
    const key = sites[0] ?? current;
    if (key === undefined) {
      loose.push(part);
      continue;
    }
    current = key;
    const lane = lanes.get(key) ?? { instructions: [], owns: [] };
    lane.instructions.push(part);
    lane.owns = [...new Set([...lane.owns, ...sites])];
    lanes.set(key, lane);
  }
  if (lanes.size === 0) {
    return parts.length === 0 ? [] : [{ name: "Lane 1", instructions: task.trim(), owns: [] }];
  }
  return [...lanes].map(([key, lane]) => ({
    name: key,
    instructions: [...loose, ...lane.instructions].join(" "),
    owns: lane.owns,
  }));
}
