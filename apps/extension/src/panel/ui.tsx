/** The pieces every view shares. */
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { ChevronDown } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

import type { PanelMessage } from "../messages.ts";

export const STOP_FAILED = "Tabs closed, but kotrai is out of reach: agents may still be running.";

/** False when the server could not be told. */
export const stop = (message: PanelMessage) =>
  chrome.runtime.sendMessage<PanelMessage, boolean>(message);

export const newId = () => crypto.randomUUID();

export const errorText = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

/** Color comes from the status words, so the dot and the label never disagree. */
export function StatusDot({ status }: { readonly status: string }) {
  const tone =
    status === "Working" || status === "Starting"
      ? "busy"
      : status === "Failed"
        ? "failed"
        : status.startsWith("Needs") || status.startsWith("Waiting") || status === "Limited"
          ? "needs"
          : status === "Done"
            ? "done"
            : "idle";
  return <span className="dot" data-tone={tone} role="img" aria-label={status} />;
}

export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly label: string }) {
  return (
    <button type="button" className="icon" aria-label={label} {...props}>
      {children}
    </button>
  );
}

export function Select({
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { readonly children: ReactNode }) {
  return (
    <span className="select">
      <select {...props}>{children}</select>
      <ChevronDown aria-hidden />
    </span>
  );
}

/** A thread blocked on an approval. Approving needs the full request in view, which only kotrai shows. */
export function ApprovalNotice(props: {
  readonly thread: OrchestrationV2ThreadShell;
  readonly href: string;
  readonly onDecline: () => void;
}) {
  const request = props.thread.pendingRuntimeRequest;
  if (!request || request.kind === "user_input" || request.kind === "auth_refresh") return null;
  return (
    <div className="notice" data-tone="needs">
      <span>The agent asks to run something.</span>
      <a href={props.href} target="_blank" rel="noreferrer">
        Approve in kotrai
      </a>
      <button type="button" className="quiet" onClick={props.onDecline}>
        Decline
      </button>
    </div>
  );
}
