import type { ReactNode } from "react";

/** kotrai's composer: the words on top, their settings and the send button underneath. */
export function PromptBox(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly rows?: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly attached?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <form
      className="prompt"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      {props.attached}
      <textarea
        aria-label={props.label}
        placeholder={props.placeholder}
        rows={props.rows ?? 2}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          props.onSubmit();
        }}
      />
      <div className="prompt-bar">{props.children}</div>
    </form>
  );
}
