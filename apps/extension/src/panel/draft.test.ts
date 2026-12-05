import { type ServerConfig, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { draftFrom, draftToPlan, draftToTasks, readDraft, startDraft } from "./draft.ts";
import { defaultSelection } from "./models.ts";

const provider = (instanceId: string, driver: string, models: Array<string>) => ({
  instanceId,
  driver,
  displayName: instanceId,
  enabled: true,
  installed: true,
  status: "ready",
  models: models.map((slug) => ({ slug, name: slug })),
});

const config = {
  providers: [
    provider("localChat", "acpRegistry", ["gemma-basic"]),
    provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"]),
  ],
  settings: {},
} as unknown as ServerConfig;
const fallback = defaultSelection(config);

const reply = (rows: ReadonlyArray<object>, kind = "plan") =>
  `Here is a draft.\n\n\`\`\`kotrai-draft\n${JSON.stringify({ kind, name: "Internships", rows })}\n\`\`\`\nEdit it as you like.`;

const draftOf = (rows: ReadonlyArray<object>, kind = "plan") => {
  const read = readDraft(reply(rows, kind));
  if (read.type !== "draft") throw new Error(read.type);
  return draftFrom(read.proposed, "d1", config);
};

const lane = (name: string, sites: ReadonlyArray<string>, agent?: string) => ({
  name,
  does: `Apply at ${name}`,
  sites,
  ...(agent ? { agent } : {}),
});

describe("a draft in a reply", () => {
  it("is set apart from the words around it, and waits while it is still being written", () => {
    expect(readDraft(reply([lane("Acme", [])]))).toMatchObject({
      type: "draft",
      before: "Here is a draft.",
      after: "Edit it as you like.",
    });
    expect(readDraft('Here.\n```kotrai-draft\n{"kind":"plan","rows":[')).toEqual({
      type: "open",
      before: "Here.",
    });
    expect(readDraft("```kotrai-draft\n{oops}\n```").type).toBe("unreadable");
    expect(readDraft("```json\n{}\n```").type).toBe("none");
  });
});

describe("turning a draft into a plan", () => {
  it("keeps each lane's agent and sites, with Sonnet for any it cannot find", () => {
    const draft = draftOf([
      lane("Acme", ["acme.com"], "claudeAgent/claude-opus-5-5"),
      lane("Globex", ["globex.com", "jobs.globex.com/apply"], "nobody/nothing"),
    ]);
    expect(draft.rows[1]!.note).toContain("nobody/nothing");
    expect(draftToPlan(draft, fallback)).toMatchObject({
      plan: {
        name: "Internships",
        lanes: [
          { name: "Acme", modelSelection: { model: "claude-opus-5-5" }, owns: ["acme.com"] },
          {
            name: "Globex",
            modelSelection: { model: "claude-sonnet-5-5" },
            owns: ["globex.com", "jobs.globex.com/apply"],
          },
        ],
      },
    });
  });

  it("never takes a short name to a paid route", () => {
    const routed = {
      providers: [
        {
          ...provider("acpRegistry_opencode", "acpRegistry", []),
          models: [
            { slug: "openrouter/openai/gpt-x", name: "OpenRouter / GPT X" },
            { slug: "openrouter/deepseek/v4", name: "OpenRouter / DeepSeek V4" },
            { slug: "opencode/deepseek-v4-free", name: "OpenCode / DeepSeek V4 Free" },
          ],
        },
      ],
      settings: {},
    } as unknown as ServerConfig;
    const agentFor = (agent: string) =>
      draftFrom({ kind: "tasks", rows: [{ name: "a", does: "b", agent }] }, "d", routed).rows[0]!
        .modelSelection?.model;
    expect(agentFor("GPT X")).toBeUndefined();
    expect(agentFor("OpenRouter / GPT X")).toBe("openrouter/openai/gpt-x");
    expect(agentFor("DeepSeek V4")).toBe("opencode/deepseek-v4-free");
  });

  it("is refused while two lanes own the same site", () => {
    const draft = draftOf([lane("Acme", ["acme.com"]), lane("Again", ["www.acme.com/jobs"])]);
    expect(draftToPlan(draft, fallback)).toEqual({
      problems: [expect.stringContaining("own the same site")],
    });
  });

  it.each(["plan", "tasks"])("is refused in a %s with a chat-only agent", (kind) => {
    const draft = draftOf([lane("Acme", ["acme.com"], "localChat/gemma-basic")], kind);
    const converted =
      kind === "plan" ? draftToPlan(draft, fallback) : draftToTasks(draft, fallback);
    expect(converted).toEqual({ problems: [expect.stringContaining("chat only")] });
  });
});

describe("starting a draft", () => {
  const api = () => {
    const calls: Array<string> = [];
    let pressed = false;
    return {
      calls,
      pressStopAll: () => (pressed = true),
      savePlan: async () => void calls.push("save"),
      startPlan: async () => (calls.push("plan"), [ThreadId.make("t1")]),
      startTask: async () => (calls.push("task"), [ThreadId.make("t2")]),
      stoppedSince: async () => pressed,
      stop: async () => void calls.push("stop"),
      stopAll: async () => void calls.push("stopAll"),
    };
  };
  const run = (using: ReturnType<typeof api>, kind = "tasks") =>
    startDraft({
      draft: draftOf([lane("Acme", ["acme.com"]), lane("Globex", ["globex.com"])], kind),
      fallback,
      started: new Set(),
      api: using,
      onStarted: () => {},
    });

  it("runs once however many times Start is pressed while it is under way", async () => {
    const using = api();
    await Promise.all([run(using, "plan"), run(using, "plan")]);
    expect(using.calls).toEqual(["save", "plan"]);
  });

  it("goes no further once Stop all is pressed, even when a launch fails", async () => {
    const using = api();
    const failing = {
      ...using,
      startTask: async () => {
        using.pressStopAll();
        throw new Error("lost");
      },
    };
    await expect(run(failing)).rejects.toThrow("lost");
    expect(using.calls).toEqual(["stopAll"]);
  });
});
