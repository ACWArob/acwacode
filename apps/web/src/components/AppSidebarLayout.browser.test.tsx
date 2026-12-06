import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("../cabinet/sidebar/CabinetSidebar"), () => ({
  default: (() => null) as never,
}));

const shownThread = vi.hoisted(() => ({
  environmentId: "env-ipad",
  threadId: "thread-ipad",
}));
// The test router has no thread route; the layout only needs to know a thread is shown.
vi.mock(import("../hooks/useShownThreadRouteTarget"), () => ({
  useShownThreadRouteTarget: () => ({
    shownTarget: { kind: "server", threadRef: shownThread } as never,
    modalOpen: false,
  }),
}));

import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRightPanelStore } from "../rightPanelStore";
import { AppSidebarLayout } from "./AppSidebarLayout";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

describe("full-screen note sheet", () => {
  it("hides the app chrome on an iPad while the sheet is maximized, and restores it after", async () => {
    await page.viewport(1180, 820);
    const ref = shownThread as unknown as ScopedThreadRef;
    useRightPanelStore.getState().open(ref, "notes");
    await using screen = await render(
      <AppSidebarLayout>
        <div>Note sheet</div>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    expect(wrapper.hasAttribute("data-study-focus-mode")).toBe(false);

    useRightPanelStore.getState().setMaximized(ref, true);
    await vi.waitFor(() => expect(wrapper.hasAttribute("data-study-focus-mode")).toBe(true));
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");

    useRightPanelStore.getState().setMaximized(ref, false);
    await vi.waitFor(() => expect(wrapper.hasAttribute("data-study-focus-mode")).toBe(false));
    useRightPanelStore.getState().close(ref);
  });
});
