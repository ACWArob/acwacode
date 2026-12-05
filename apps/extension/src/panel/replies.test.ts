import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { replyCommand } from "./replies.ts";

const thread = (request: { id: string; kind: string } | null) =>
  ({ id: "t1", pendingRuntimeRequest: request }) as unknown as OrchestrationV2ThreadShell;

const projection = {
  turnItems: [
    {
      type: "user_input_request",
      requestId: "q",
      questions: [{ id: "which" }, { id: "many", multiSelect: true }],
    },
  ],
} as unknown as OrchestrationV2ThreadProjection;

const reply = (
  request: { id: string; kind: string } | null,
  loaded: OrchestrationV2ThreadProjection | undefined = projection,
) => replyCommand({ thread: thread(request), projection: loaded, text: "yes", newId: () => "id" });

describe("replyCommand", () => {
  it("answers the questions the thread is waiting on", () => {
    expect(reply({ id: "q", kind: "user_input" })).toEqual({
      type: "runtime-request.respond",
      commandId: "id",
      threadId: "t1",
      requestId: "q",
      answers: { which: "yes", many: ["yes"] },
    });
  });

  it.each([
    ["nothing is pending", null],
    ["an approval is pending", { id: "a", kind: "command" }],
    ["the question is not loaded", { id: "other", kind: "user_input" }],
  ])("sends an ordinary message when %s", (_name, request) => {
    expect(reply(request)).toMatchObject({
      type: "message.dispatch",
      threadId: "t1",
      text: "yes",
      deliveryIntent: "auto",
    });
  });
});
