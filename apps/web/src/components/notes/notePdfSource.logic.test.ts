import { describe, expect, it } from "vite-plus/test";

import {
  fnv1aHex,
  notePdfFileName,
  planPdfPages,
  SmallLru,
  widthBucket,
} from "./notePdfSource.logic";

describe("widthBucket", () => {
  it("rounds up to 200px buckets", () => {
    expect(widthBucket(1)).toBe(200);
    expect(widthBucket(200)).toBe(200);
    expect(widthBucket(201)).toBe(400);
    expect(widthBucket(1199.5)).toBe(1200);
    expect(widthBucket(0)).toBe(200);
    expect(widthBucket(Number.NaN)).toBe(200);
  });
});

describe("SmallLru", () => {
  it("evicts the least recently used entry and reports replacements and clears", () => {
    const evicted: string[] = [];
    const lru = new SmallLru<string, number>(2, (value, key) => evicted.push(`${key}=${value}`));
    lru.set("a", 1);
    lru.set("b", 2);
    expect(lru.get("a")).toBe(1);
    lru.set("c", 3);
    expect(evicted).toEqual(["b=2"]);
    expect(lru.get("b")).toBeUndefined();
    lru.set("a", 10);
    expect(evicted).toEqual(["b=2", "a=1"]);
    lru.set("a", 10);
    expect(evicted).toHaveLength(2);
    lru.delete("c");
    lru.clear();
    expect(evicted).toEqual(["b=2", "a=1", "c=3", "a=10"]);
    expect(lru.size).toBe(0);
  });
});

describe("fnv1aHex", () => {
  it("matches the reference vectors", () => {
    expect(fnv1aHex(new Uint8Array())).toBe("811c9dc5");
    expect(fnv1aHex(new TextEncoder().encode("a"))).toBe("e40c292c");
    expect(fnv1aHex(new TextEncoder().encode("foobar"))).toBe("bf9cf968");
  });
});

describe("notePdfFileName", () => {
  it("keeps a safe stem and appends the hash", () => {
    expect(notePdfFileName("Lecture 3 — Graphs.PDF", "0a1b2c3d")).toBe(
      "Lecture 3 - Graphs-0a1b2c3d.pdf",
    );
    expect(notePdfFileName("../../etc/passwd.pdf", "00000000")).toBe("passwd-00000000.pdf");
    expect(notePdfFileName("...pdf", "00000000")).toBe("slides-00000000.pdf");
    expect(notePdfFileName("con.pdf", "00000000")).toBe("con-00000000.pdf");
    expect(notePdfFileName(`${"x".repeat(300)}.pdf`, "00000000")).toHaveLength(120 + 4);
  });
});

describe("planPdfPages", () => {
  it("fills the room under the page cap and counts the rest", () => {
    expect(planPdfPages(3, 1)).toEqual({ pages: [1, 2, 3], omitted: 0 });
    expect(planPdfPages(10, 195)).toEqual({ pages: [1, 2, 3, 4, 5], omitted: 5 });
    expect(planPdfPages(4, 200)).toEqual({ pages: [], omitted: 4 });
    expect(planPdfPages(0, 0)).toEqual({ pages: [], omitted: 0 });
    expect(planPdfPages(5, 0, 3)).toEqual({ pages: [1, 2, 3], omitted: 2 });
  });
});
