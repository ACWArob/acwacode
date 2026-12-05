/**
 * The one composer every mode ends in: what goes along on top, the words, then the agent, the
 * "Make" menu and send.
 */
import { ArrowUp, ListChecks, Route, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import { DRAFT_LABELS, type DraftKind } from "./draft.ts";

const ICONS = { plan: Route, tasks: ListChecks };

export function Composer(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly sendLabel: string;
  readonly canSend: boolean;
  /** Offers the "Make" menu. Resolves true once the request is on its way. */
  readonly onDraft?: ((kind: DraftKind) => Promise<boolean>) | undefined;
  readonly chip?: ReactNode;
  /** Pickers, left of send. */
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  /** Chosen from the menu before anything was typed. */
  const [intent, setIntent] = useState<DraftKind>();
  const input = useRef<HTMLTextAreaElement>(null);
  const menu = useId();
  // A chosen draft waits while it cannot be asked for; it must never go out as a plain message.
  const waiting = intent !== undefined && !props.onDraft;
  // A draft that did not go out stays chosen, so pressing send again never runs the goal.
  const draft = (kind: DraftKind) =>
    void props.onDraft!(kind).then((sent) => setIntent(sent ? undefined : kind));
  const submit = () => {
    if (!props.canSend || waiting) return;
    if (intent) draft(intent);
    else props.onSubmit();
  };
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {(props.chip || intent) && (
        <div className="chips">
          {props.chip}
          {intent && (
            <button type="button" className="intent" onClick={() => setIntent(undefined)}>
              {DRAFT_LABELS[intent]}
              {waiting && " · after this run"}
              <X aria-label="Cancel" />
            </button>
          )}
        </div>
      )}
      <textarea
        ref={input}
        aria-label={props.label}
        placeholder={intent ? "Describe the goal; nothing starts until you say" : props.placeholder}
        rows={2}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
      />
      <div className="composer-bar">
        {props.onDraft && (
          <>
            <button
              type="button"
              className="pill"
              aria-label="Make a plan or tasks"
              popoverTarget={menu}
            >
              <ListChecks aria-hidden />
              <span>Make</span>
            </button>
            <div id={menu} popover="auto" className="menu make-menu">
              {(["plan", "tasks"] as const).map((kind) => {
                const Icon = ICONS[kind];
                return (
                  <button
                    type="button"
                    key={kind}
                    popoverTarget={menu}
                    popoverTargetAction="hide"
                    onClick={() => {
                      if (props.value.trim() && props.canSend) return draft(kind);
                      setIntent(kind);
                      input.current?.focus();
                    }}
                  >
                    <Icon aria-hidden />
                    {DRAFT_LABELS[kind]}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {props.children}
        <span className="grow" />
        {props.actions}
        <button
          type="submit"
          className="send"
          aria-label={intent ? DRAFT_LABELS[intent] : props.sendLabel}
          disabled={!props.canSend || waiting}
        >
          <ArrowUp />
        </button>
      </div>
    </form>
  );
}
