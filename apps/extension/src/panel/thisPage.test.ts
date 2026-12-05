import { describe, expect, it } from "vite-plus/test";

import { type PageSource, readThisPage } from "./thisPage.ts";

const source = (url: string | undefined, selection: () => Promise<string>): PageSource => ({
  activeTab: async () => ({ id: 7, ...(url === undefined ? {} : { url }) }),
  selection,
});

describe("This page", () => {
  it("takes the current tab's address and whatever is selected in it", async () => {
    await expect(
      readThisPage(source("https://example.com/a", async () => " picked\n")),
    ).resolves.toEqual({ url: "https://example.com/a", selection: "picked" });
  });

  it("still attaches the address when the page refuses the selection", async () => {
    await expect(
      readThisPage(source("https://example.com/a", () => Promise.reject(new Error("no")))),
    ).resolves.toEqual({ url: "https://example.com/a", selection: "" });
  });

  it.each([undefined, "chrome://settings/", "chrome-extension://abc/page.html", "file:///a"])(
    "reads nothing from %s",
    async (url) => {
      let read = false;
      const attempt = readThisPage(
        source(url, async () => {
          read = true;
          return "";
        }),
      );
      await expect(attempt).rejects.toThrow("web page");
      expect(read).toBe(false);
    },
  );
});
