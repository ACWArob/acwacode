/**
 * Network rules for the agents' tabs only. A response that would leave a file on disk is sent to
 * a page saying so instead, and no navigation reaches a site another lane owns.
 */
import type { AgentBrowserOwner } from "@t3tools/contracts";
import { parseOwnedEntry } from "@t3tools/shared/browserOwnership";

export const BLOCKED_PAGE = "blocked.html";

/** Content types Chrome shows; anything else declared would be saved. */
const SHOWN = [
  "text/html*",
  "text/plain*",
  "text/xml*",
  "text/css*",
  "text/javascript*",
  "text/markdown*",
  "image/*",
  "video/*",
  "audio/*",
  "application/json*",
  "application/xml*",
  "application/pdf*",
  "application/javascript*",
  "application/*+json*",
  "application/*+xml*",
];

export const DOWNLOAD_RULE_IDS = [1, 2];
/** Ids from here on belong to the lane rules. */
export const FIRST_LANE_RULE_ID = 100;

export function downloadRules(tabIds: Array<number>): Array<chrome.declarativeNetRequest.Rule> {
  const rule = (
    id: number,
    headers: Partial<chrome.declarativeNetRequest.RuleCondition>,
  ): chrome.declarativeNetRequest.Rule => ({
    id,
    priority: 1,
    action: { type: "redirect", redirect: { extensionPath: `/${BLOCKED_PAGE}` } },
    condition: { tabIds, resourceTypes: ["main_frame", "sub_frame"], ...headers },
  });
  return [
    rule(DOWNLOAD_RULE_IDS[0]!, {
      responseHeaders: [{ header: "content-disposition", values: ["attachment*"] }],
    }),
    // Anything not declared as something Chrome shows, an untyped body included; not redirects.
    rule(DOWNLOAD_RULE_IDS[1]!, {
      excludedResponseHeaders: [{ header: "content-type", values: SHOWN }, { header: "location" }],
    }),
  ];
}

/** The URL patterns of one owned entry. */
const filtersFor = (entry: string) => {
  const site = parseOwnedEntry(entry);
  if (site === null) return [];
  const hosts = site.host === "localhost" ? ["localhost", "127.0.0.1"] : [site.host];
  const path = site.path.map(encodeURIComponent).join("/");
  return hosts.map((host) => {
    const port = site.port === null ? "" : `:${site.port}`;
    if (path === "") return `||${host}${port}^`;
    return `||${host}${port || "*"}/${path}^`;
  });
};

/** Stops a click or a form from reaching another lane's site, before anything is sent. */
export function laneRules(
  tabId: number,
  denied: ReadonlyArray<AgentBrowserOwner>,
  firstId: number,
): Array<chrome.declarativeNetRequest.Rule> {
  return denied
    .flatMap((owner) => owner.owns.flatMap(filtersFor))
    .map((urlFilter, index) => ({
      id: firstId + index,
      priority: 2,
      action: { type: "block" },
      condition: { tabIds: [tabId], urlFilter, resourceTypes: ["main_frame", "sub_frame"] },
    }));
}
