import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { runPageAction } from "./agent.ts";
import type { PageOutcome, SharedPage } from "./protocol.ts";

const ARTICLE = "The library opens at nine and closes at five on weekdays. ".repeat(5);

const PAGE = `
  <nav>Home Pricing</nav>
  <main>
    <h1>Opening hours</h1>
    <p>${ARTICLE}</p>
    <p style="display:none">HIDDEN-TEXT</p>
    <form>
      <label>Name <input name="name" value="TYPED-NAME"></label>
      <textarea>TYPED-NOTES</textarea>
      <input type="checkbox" checked>
      <select><option>Small</option><option selected>CHOSEN-OPTION</option></select>
      <input type="password" value="TYPED-PASSWORD">
      <input autocomplete="one-time-code" value="TYPED-OTP">
      <input autocomplete="cc-number" value="4111111111111111">
      <div contenteditable="true">TYPED-IN-FORM</div>
      <output>COMPUTED-VALUE</output>
      <a href="/help">Help</a>
    </form>
    <div role="textbox" contenteditable="true" aria-label="Message">TYPED-DRAFT <a href="/x">DRAFT-LINK</a></div>
    <div contenteditable="true" aria-label="One-time code">TYPED-CODE-BOX</div>
    <div role="combobox">TYPED-SEARCH</div>
    <p id="quote">Closed on holidays.</p>
    <p>Your verification code is 482913.</p>
  </main>`;

const SECRETS = /TYPED-|CHOSEN-|COMPUTED-|DRAFT-|4111|482913|HIDDEN-/;

const share = () => runPageAction({ type: "share" }) as SharedPage;

const select = (node: Node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
};

describe("the shared tab's text", () => {
  beforeEach(() => {
    // Chrome has this; jsdom does not.
    Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
      configurable: true,
      get(this: HTMLElement) {
        return this.getAttribute("contenteditable") === "true";
      },
    });
    document.body.innerHTML = PAGE;
    document.title = "Library";
    getSelection()!.removeAllRanges();
  });

  it("is the main content, with no form value or sensitive field", () => {
    const page = share();
    expect(page.text).toContain("Opening hours");
    expect(page.text).toContain("Closed on holidays.");
    expect(page.text).toContain("[code hidden]");
    expect(page.text).not.toMatch(SECRETS);
    expect(page.text).not.toContain("Pricing");
    expect(page.title).toBe("Library");
  });

  it("is trimmed to a sane size", () => {
    document.body.innerHTML = `<main>${"long words ".repeat(5_000)}</main>`;
    expect(share().text.length).toBeLessThan(16_100);
    expect(share().text).toContain("more characters");
  });

  it("carries the selection, but none that reaches into a field", () => {
    select(document.getElementById("quote")!);
    expect(share().selection).toBe("Closed on holidays.");
    select(document.querySelector("main")!);
    expect(share().selection).toBe("");
    select(document.querySelector("[role=textbox]")!.firstChild!.parentElement!);
    expect(share().selection).toBe("");
  });

  it("keeps form values out when the agent reads the user's tab", () => {
    // jsdom lays nothing out.
    Element.prototype.getBoundingClientRect = () =>
      ({ x: 0, y: 0, width: 9, height: 9 }) as DOMRect;
    Element.prototype.checkVisibility = () => true;
    const outcome = runPageAction({ type: "read", offset: 0, shared: true }) as PageOutcome;
    const read = outcome.ok ? outcome.result.page! : "";
    expect(read).toContain('"Name" filled');
    expect(read).toContain("only the user may fill or read it");
    expect(read).not.toMatch(/TYPED-|DRAFT-|COMPUTED-|4111|482913|checked|selected=/);
    expect(runPageAction({ type: "hasText", text: "typed-draft", shared: true })).toBe(false);
  });
});

describe("a read in pages, for an agent that takes only so much", () => {
  it("reaches every element, the last ones included", () => {
    document.body.innerHTML = Array.from({ length: 60 }, (_, n) => `<button>b${n}</button>`).join(
      "",
    );
    // jsdom lays nothing out.
    Object.assign(Element.prototype, { checkVisibility: () => true });
    using _box = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 1, height: 1 } as DOMRect);
    const pages: Array<string> = [];
    let offset: number | undefined = 0;
    while (offset !== undefined && pages.length < 20) {
      const outcome = runPageAction({ type: "read", offset, budget: 500 }) as PageOutcome;
      if (!outcome.ok) throw new Error(outcome.message);
      pages.push(outcome.result.page!);
      offset = outcome.result.nextOffset;
    }
    expect(pages.length).toBeGreaterThan(2);
    expect(Math.max(...pages.map((page) => page.length))).toBeLessThan(600);
    expect(pages.join("")).toContain('button "b59"');
  });
});
