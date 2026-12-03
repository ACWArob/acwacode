import { expect, it } from "vite-plus/test";

import { savedContextPath } from "./longChatNotice.logic";

it("opens only the file recorded by an automatic history handoff", () => {
  const summary = "/project/.kotrai/history/thread-4.md";
  expect(savedContextPath({ title: "Earlier context saved", summary })).toBe(summary);
  expect(savedContextPath({ title: "Recovered context", summary })).toBeNull();
  expect(
    savedContextPath({ title: "Earlier context saved", summary: "https://example.com" }),
  ).toBeNull();
  expect(
    savedContextPath({
      title: "Earlier context saved",
      summary: "C:\\project\\.kotrai\\history\\thread-4.md",
    }),
  ).toBe("C:\\project\\.kotrai\\history\\thread-4.md");
});
