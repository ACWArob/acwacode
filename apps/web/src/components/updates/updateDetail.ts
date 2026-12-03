import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { useThreadProjection } from "../../state/entities";
import type { UpdateStatus } from "./updates.logic";

type Projection = NonNullable<ReturnType<typeof useThreadProjection>>["projection"];

/** What an update shows from its thread's detail: the latest reply and anything it is asking. */
export function updateDetail(status: UpdateStatus, projection: Projection) {
  const pending = derivePendingThreadRequests(projection);
  const approval = pending.approvals[0];
  const question = pending.userInputs[0];
  const replies = projection.visibleTurnItems.flatMap(({ item }) =>
    item.type === "assistant_message" && item.text.trim() ? [item] : [],
  );
  return {
    pending,
    replies,
    message: replies.at(-1),
    request:
      approval?.detail ??
      approval?.reason ??
      question?.questions.map((entry) => entry.question).join(" ") ??
      (status === "Needs you" ? "Open the thread to respond." : undefined),
  };
}
