import { type ServerConfig, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { Composer } from "./Composer.tsx";
import { DraftCard } from "./DraftCard.tsx";
import type { Server } from "./useServer.ts";

const config = {
  providers: [
    {
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      enabled: true,
      installed: true,
      status: "ready",
      models: [{ slug: "claude-sonnet-5-5", name: "Sonnet" }],
    },
  ],
  settings: {},
} as unknown as ServerConfig;

const setup = () => {
  const calls: Array<string> = [];
  const stored = new Map<string, unknown>();
  const area = {
    get: async (key: string) => ({ [key]: stored.get(key) }),
    set: async (values: object) =>
      Object.entries(values).forEach(([key, value]) => stored.set(key, value)),
    remove: async () => {},
  };
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    chrome: {
      storage: {
        local: area,
        session: area,
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
    },
  });
  const call = (method: string, answer: unknown) => () =>
    Effect.sync(() => {
      calls.push(method);
      return answer;
    });
  const server = {
    config,
    state: { plans: [], tasks: [] },
    setState: () => {},
    refresh: async () => {},
    client: {
      [WS_METHODS.agentBrowserSavePlan]: call("savePlan", { plans: [], tasks: [] }),
      [WS_METHODS.agentBrowserStartPlan]: call("startPlan", { threadIds: ["t1"] }),
      [WS_METHODS.agentBrowserStartTask]: call("startTask", { threadIds: ["t2"] }),
    },
  } as unknown as Server;
  return { calls, server };
};

const rows = [
  { name: "Acme", does: "Apply at Acme" },
  { name: "Globex", does: "Apply at Globex" },
];

describe("a draft card", () => {
  it.each([
    ["plan", ["savePlan", "startPlan"]],
    ["tasks", ["startTask"]],
  ] as const)("starts nothing in a %s until Start is pressed", async (kind, started) => {
    const { calls, server } = setup();
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(DraftCard, {
          id: kind,
          proposed: { kind, name: "Internships", rows },
          server,
          actions: { openPlan: () => {}, showTasks: () => {} },
        }),
      );
    });
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (each) => (each.getAttribute("aria-label") ?? each.textContent) === label,
      )!;
    // Reading and editing the card is not starting it.
    await act(async () => button(kind === "plan" ? "Remove lane" : "Remove task").click());
    expect(calls).toEqual([]);

    await act(async () => button("Start").click());
    await act(() => vi.waitFor(() => expect(calls).toEqual(started)));
    await act(async () => root.unmount());
    container.remove();
  });
});

describe("a draft chosen before its goal is typed", () => {
  it("never goes out as a plain message when drafting is briefly unavailable", async () => {
    const { calls } = setup();
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const render = (canDraft: boolean, value: string) =>
      act(async () =>
        root.render(
          createElement(Composer, {
            label: "Message",
            placeholder: "",
            sendLabel: "Send",
            value,
            onChange: () => {},
            onSubmit: () => void calls.push("send"),
            onDraft: canDraft ? async () => (calls.push("draft"), true) : undefined,
            canSend: true,
          }),
        ),
      );
    await render(true, "");
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((each) => each.textContent === "Make a plan")!
        .click(),
    );
    // A run starts while the goal is being typed.
    await render(false, "apply to these");
    await act(async () => void container.querySelector("form")!.requestSubmit());
    expect(calls).toEqual([]);
    await render(true, "apply to these");
    await act(async () => void container.querySelector("form")!.requestSubmit());
    expect(calls).toEqual(["draft"]);
    await act(async () => root.unmount());
    container.remove();
  });
});
