/**
 * Note sheet strokes and items have no ids, so a stored entry is identified by its JSON. A save
 * names the entries its device erased by these hashes, and the server keeps every other entry.
 */
export function noteInkHash(entry: unknown): string {
  const text = JSON.stringify(entry);
  // cyrb53: 53 bits keeps a false match between a sheet's few thousand entries negligible.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** An item is named by its id, so moving or editing it is never an erase. */
export const noteItemTombstone = (id: string): string => noteInkHash(`item:${id}`);

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * A stored stroke exactly as the sheet client writes it back (0.1 coordinates, 0.01 pressure),
 * or null when the client cannot read it, so the server compares what the client can keep.
 */
export function canonicalNoteStroke(entry: unknown) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const { t, c, w, d } = entry as Record<string, unknown>;
  if (t !== "p" && t !== "h") return null;
  if (typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) return null;
  if (typeof w !== "number" || !Number.isFinite(w) || w <= 0 || w > 100) return null;
  if (!Array.isArray(d) || d.length === 0 || d.length % 3 !== 0) return null;
  if (!d.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  const points = d as number[];
  return {
    t,
    c,
    w,
    d: points.map((value, index) =>
      index % 3 === 2 ? Math.round(Math.max(0, Math.min(1, value)) * 100) / 100 : round(value),
    ),
  };
}
