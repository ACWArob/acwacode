/** Where a reply typed in the panel goes. */
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import { CommandId, MessageId } from "@t3tools/contracts";

/** The questions the thread is blocked on, if it is blocked on questions. */
export function pendingQuestions(
  thread: OrchestrationV2ThreadShell,
  projection: OrchestrationV2ThreadProjection | undefined,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  const request = thread.pendingRuntimeRequest;
  if (request?.kind !== "user_input" || !projection) return [];
  for (const item of projection.turnItems) {
    if (item.type === "user_input_request" && item.requestId === request.id) return item.questions;
  }
  return [];
}

export function lastAgentMessage(projection: OrchestrationV2ThreadProjection | undefined) {
  return projection?.messages.findLast((message) => message.role === "assistant")?.text ?? "";
}

/**
 * A reply answers the agent's questions when it is waiting on them; otherwise it is an ordinary
 * message, which the server steers into a running turn or starts a new one with.
 */
export function replyCommand(input: {
  readonly thread: OrchestrationV2ThreadShell;
  readonly projection: OrchestrationV2ThreadProjection | undefined;
  readonly text: string;
  readonly newId: () => string;
}): OrchestrationV2Command {
  const { thread, text, newId } = input;
  const questions = pendingQuestions(thread, input.projection);
  const request = thread.pendingRuntimeRequest;
  const commandId = CommandId.make(newId());
  if (request && questions.length > 0) {
    return {
      type: "runtime-request.respond",
      commandId,
      threadId: thread.id,
      requestId: request.id,
      answers: Object.fromEntries(
        questions.map((question) => [question.id, question.multiSelect ? [text] : text]),
      ),
    };
  }
  return {
    type: "message.dispatch",
    commandId,
    createdBy: "user",
    creationSource: "web",
    threadId: thread.id,
    messageId: MessageId.make(newId()),
    text,
    attachments: [],
    deliveryIntent: "auto",
    dispatchMode: { type: "start_immediately" },
  };
}
