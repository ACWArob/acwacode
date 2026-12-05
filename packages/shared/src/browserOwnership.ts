/**
 * Which sites a browser lane owns. An entry is a whole site ("example.com", subdomains included,
 * any port unless one is given) or a URL prefix ("example.com/forms", that host and path only).
 * The server refuses opens with this, the extension re-checks the page it is about to act on, and
 * the plan screen flags overlaps before a plan starts.
 */

interface Site {
  readonly host: string;
  readonly port: string | null;
  readonly path: ReadonlyArray<string>;
}

interface Owner {
  readonly lane: string;
  readonly owns: ReadonlyArray<string>;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

const normalizeHost = (host: string) => {
  const bare = host.toLowerCase().replace(/\.$/, "");
  return LOOPBACK.has(bare) ? "localhost" : bare;
};

const decodeSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    return segment.toLowerCase();
  }
};

const segments = (pathname: string) => pathname.split("/").filter(Boolean).map(decodeSegment);

const parseUrl = (value: string): URL | null => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

const defaultPort = (url: URL) => url.port || (url.protocol === "https:" ? "443" : "80");

/** Null when the entry names no site. */
export function parseOwnedEntry(entry: string): Site | null {
  const trimmed = entry.trim().replace(/^\*\./, "");
  if (trimmed === "" || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = parseUrl(withScheme);
  if (url === null || url.username !== "" || url.password !== "") return null;
  const host = normalizeHost(url.hostname).replace(/^www\./, "");
  if (host !== "localhost" && !host.includes(".") && !host.startsWith("[")) return null;
  // `URL` drops a default port, so read what was typed.
  const typedPort = /^[a-z][a-z0-9+.-]*:\/\/(?:\[[^\]]*\]|[^/?#:]*):(\d+)/i.exec(withScheme)?.[1];
  return { host, port: typedPort ?? null, path: segments(url.pathname) };
}

const isHostOrSubdomain = (host: string, parent: string) =>
  host === parent || host.endsWith(`.${parent}`);

const isPrefix = (prefix: ReadonlyArray<string>, path: ReadonlyArray<string>) =>
  prefix.every((segment, index) => path[index] === segment);

const covers = (site: Site, url: URL) => {
  if (site.port !== null && site.port !== defaultPort(url)) return false;
  const host = normalizeHost(url.hostname);
  if (site.path.length === 0) return isHostOrSubdomain(host, site.host);
  return host.replace(/^www\./, "") === site.host && isPrefix(site.path, segments(url.pathname));
};

const overlaps = (left: Site, right: Site) => {
  if (left.port !== null && right.port !== null && left.port !== right.port) return false;
  if (left.path.length === 0 && isHostOrSubdomain(right.host, left.host)) return true;
  if (right.path.length === 0 && isHostOrSubdomain(left.host, right.host)) return true;
  return (
    left.host === right.host && (isPrefix(left.path, right.path) || isPrefix(right.path, left.path))
  );
};

/** The lane among `owners` that owns `value`, if any. */
export function ownerOfUrl<T extends Owner>(value: string, owners: ReadonlyArray<T>): T | null {
  const url = parseUrl(value);
  if (url === null) return null;
  return (
    owners.find((owner) =>
      owner.owns.some((entry) => {
        const site = parseOwnedEntry(entry);
        return site !== null && covers(site, url);
      }),
    ) ?? null
  );
}

/** Why these lanes cannot start together: unreadable entries and sites two lanes both own. */
export function ownershipProblems(lanes: ReadonlyArray<Owner>): Array<string> {
  const problems: Array<string> = [];
  const seen: Array<{ readonly lane: number; readonly entry: string; readonly site: Site }> = [];
  lanes.forEach((owner, lane) => {
    for (const entry of owner.owns) {
      const site = parseOwnedEntry(entry);
      if (site === null) {
        problems.push(`${owner.lane}: "${entry}" is not a domain or URL.`);
        continue;
      }
      for (const other of seen) {
        if (other.lane !== lane && overlaps(other.site, site)) {
          problems.push(
            `${lanes[other.lane]!.lane} (${other.entry}) and ${owner.lane} (${entry}) own the same site.`,
          );
        }
      }
      seen.push({ lane, entry, site });
    }
  });
  return problems;
}
