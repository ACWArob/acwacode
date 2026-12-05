import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  type AgentBrowserRequest,
  type AgentBrowserResponse,
  type BrowserPlan,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentBrowser from "./AgentBrowser.ts";
import * as AgentBrowserBroker from "./AgentBrowserBroker.ts";

const providerInstanceId = ProviderInstanceId.make("claudeAgent");
const projectId = ProjectId.make("project-1");
const modelSelection = { instanceId: providerInstanceId, model: "claude-opus-5" };

const lane = (id: string, name: string, owns: Array<string>) => ({
  id,
  name,
  modelSelection,
  instructions: `Fill the ${name} form`,
  owns,
});

const plan: BrowserPlan = {
  id: "plan-1",
  name: "Two forms",
  lanes: [lane("a", "Form A", ["localhost:8123/form-a"]), lane("b", "Shop", ["example.com"])],
};

/** Threads the launch mock created, and children delegated from them. */
const setup = () => {
  const launched: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const parents = new Map<string, ThreadId>();
  /** Which agent sent a thread its work. */
  const senders = new Map<string, ThreadId>();
  /** The model a thread runs on, where it is not the usual one. */
  const models = new Map<string, string>();
  const layer = AgentBrowser.layer.pipe(
    Layer.provideMerge(AgentBrowserBroker.layer),
    Layer.provide(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (threadId) =>
          Effect.succeed({
            id: threadId,
            title: "Task",
            modelSelection: { ...modelSelection, model: models.get(threadId) ?? "claude-opus-5" },
            activeRunId: null,
            latestRunId: null,
            lineage: { parentThreadId: parents.get(threadId) ?? null },
          } as never),
        getThreadRecords: (threadId) =>
          Effect.succeed({ messages: [{ senderThreadId: senders.get(threadId) }] } as never),
      }),
    ),
    Layer.provide(
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        launch: (input) =>
          Effect.sync(() => {
            launched.push(input);
            return {} as never;
          }),
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectService.ProjectService)({
        listShells: () => Effect.succeed([{ id: projectId, title: "Browser tasks" } as never]),
      }),
    ),
    Layer.provide(
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "" }),
    ),
    Layer.provide(
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
    ),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-browser-test-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return { layer, launched, parents, senders, models };
};

type Answer = (request: AgentBrowserRequest) => Pick<AgentBrowserResponse, "result" | "error">;

/** A connected extension that records each request and answers with `answer`. */
const connectExtension = Effect.fn(function* (answer: Answer) {
  const broker = yield* AgentBrowserBroker.AgentBrowserBroker;
  const requests: Array<AgentBrowserRequest> = [];
  const connected = yield* Queue.unbounded<string>();
  const fiber = yield* broker.connect("chrome").pipe(
    Stream.runForEach((event) => {
      if (event.type === "connected") return Queue.offer(connected, event.connectionId);
      requests.push(event.request);
      return broker.respond({
        connectionId: event.connectionId,
        requestId: event.request.requestId,
        ...answer(event.request),
      });
    }),
    Effect.forkScoped,
  );
  yield* Queue.take(connected);
  return { requests, disconnect: Fiber.interrupt(fiber) };
});

const echo: Answer = (request) => ({
  result: { url: (request.input as { url?: string }).url ?? "about:blank", title: "Page" },
});

const caller = (threadId: ThreadId) => ({ threadId, providerInstanceId });

describe("AgentBrowser", () => {
  it.effect("forwards a call to the extension and returns its answer", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const extension = yield* connectExtension(echo);
      const browser = yield* AgentBrowser.AgentBrowser;
      const result = yield* browser.call(caller(ThreadId.make("loose")), "open", {
        url: "example.org/page",
      });
      expect(result.url).toBe("https://example.org/page");
      expect(extension.requests).toMatchObject([
        {
          operation: "open",
          threadId: "loose",
          agent: "claudeAgent",
          title: "Task",
          denied: [],
          input: { url: "https://example.org/page" },
        },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("asks for a read in pages only for a model that takes small requests", () => {
    const { layer, models } = setup();
    models.set("small", "groq/openai/gpt-oss-120b");
    return Effect.gen(function* () {
      const extension = yield* connectExtension(echo);
      const browser = yield* AgentBrowser.AgentBrowser;
      yield* browser.call(caller(ThreadId.make("small")), "read", { offset: 7 });
      yield* browser.call(caller(ThreadId.make("loose")), "read", {});
      expect(extension.requests.map((request) => request.input)).toEqual([
        { offset: 7, budget: 3_500 },
        {},
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reports a missing or lost extension and passes its refusals on", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const browser = yield* AgentBrowser.AgentBrowser;
      const click = browser.call(caller(ThreadId.make("loose")), "click", { ref: 1 });
      expect((yield* Effect.flip(click))._tag).toBe("AgentBrowserNotConnectedError");
      const extension = yield* connectExtension(() => ({
        error: { reason: "needs_user", message: "That is a password field." },
      }));
      expect((yield* Effect.flip(click)).message).toBe("Needs Adam: That is a password field.");
      yield* extension.disconnect;
      expect((yield* Effect.flip(click))._tag).toBe("AgentBrowserNotConnectedError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps each lane of a plan, and its delegates, off the other lanes' sites", () => {
    const { layer, launched, parents, senders } = setup();
    return Effect.gen(function* () {
      const extension = yield* connectExtension((request) =>
        request.operation === "click"
          ? { result: { url: "https://shop.example.com/", title: "Followed a link" } }
          : echo(request),
      );
      const browser = yield* AgentBrowser.AgentBrowser;
      yield* browser.savePlan(plan);
      const { threadIds } = yield* browser.startPlan({ planId: plan.id });
      expect(launched.map((input) => [input.threadId, input.title])).toEqual([
        [threadIds[0], "Two forms: Form A"],
        [threadIds[1], "Two forms: Shop"],
      ]);
      const formThread = threadIds[0]!;

      yield* browser.call(caller(formThread), "open", { url: "http://localhost:8123/form-a" });
      expect(extension.requests.at(-1)?.denied).toEqual([{ lane: "Shop", owns: ["example.com"] }]);

      const refused = yield* Effect.flip(
        browser.call(caller(formThread), "open", { url: "https://www.example.com/" }),
      );
      expect(refused.message).toBe("www.example.com is owned by Shop, ask Adam.");
      expect(extension.requests).toHaveLength(1);

      // A link that lands on another lane's site keeps that page's content from the agent.
      const followed = yield* Effect.flip(browser.call(caller(formThread), "click", { ref: 1 }));
      expect(followed._tag).toBe("AgentBrowserDomainOwnedError");

      const child = ThreadId.make("child");
      parents.set(child, formThread);
      const delegated = yield* Effect.flip(
        browser.call(caller(child), "open", { url: "https://example.com/" }),
      );
      expect(delegated._tag).toBe("AgentBrowserDomainOwnedError");

      // Nor does a thread the lane created, or one it only sent work to.
      const created = ThreadId.make("created");
      senders.set(created, child);
      const sent = yield* Effect.flip(
        browser.call(caller(created), "open", { url: "https://example.com/" }),
      );
      expect(sent._tag).toBe("AgentBrowserDomainOwnedError");

      // The other lane may use its own site.
      yield* browser.call(caller(threadIds[1]!), "open", { url: "https://example.com/" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to start a plan whose lanes own the same site", () => {
    const { layer, launched } = setup();
    return Effect.gen(function* () {
      const browser = yield* AgentBrowser.AgentBrowser;
      yield* browser.savePlan({
        ...plan,
        lanes: [lane("a", "One", ["example.com"]), lane("b", "Two", ["docs.example.com"])],
      });
      const refused = yield* Effect.flip(browser.startPlan({ planId: plan.id }));
      expect(refused.message).toContain("own the same site");
      expect(launched).toEqual([]);
      expect((yield* browser.getState).tasks).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("starts no task or plan lane on a model that cannot control the browser", () => {
    const { layer, launched } = setup();
    const chatOnly = { instanceId: ProviderInstanceId.make("localChat"), model: "qwen-deep" };
    return Effect.gen(function* () {
      const browser = yield* AgentBrowser.AgentBrowser;
      const task = yield* Effect.flip(
        browser.startTask({ text: "Open example.com", modelSelection: chatOnly }),
      );
      expect(task.message).toContain("chat only");
      yield* browser.savePlan({
        ...plan,
        lanes: [plan.lanes[0]!, { ...plan.lanes[1]!, modelSelection: chatOnly }],
      });
      const refused = yield* Effect.flip(browser.startPlan({ planId: plan.id }));
      expect(refused.message).toContain("Shop uses qwen-deep");
      // Not even the lane that could run starts.
      expect(launched).toEqual([]);
      expect((yield* browser.getState).tasks).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("uploads only files from the attachments folder", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const extension = yield* connectExtension(echo);
      const browser = yield* AgentBrowser.AgentBrowser;
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      const inside = path.join(config.attachmentsDir, "cv.txt");
      const outside = path.join(config.stateDir, "secret.txt");
      yield* fs.writeFileString(inside, "hi");
      yield* fs.writeFileString(outside, "no");
      const link = path.join(config.attachmentsDir, "link.txt");
      yield* fs.symlink(outside, link);
      const upload = (attachmentPath: string) =>
        browser.call(caller(ThreadId.make("loose")), "upload", { ref: 1, attachmentPath });
      for (const refused of [outside, link]) {
        expect((yield* Effect.flip(upload(refused)))._tag).toBe("AgentBrowserRequestError");
      }
      expect(extension.requests).toEqual([]);
      yield* upload(inside);
      expect(extension.requests[0]?.file).toEqual({
        name: "cv.txt",
        mimeType: "text/plain",
        base64: "aGk=",
      });
    }).pipe(Effect.provide(layer));
  });
});
