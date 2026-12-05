/** The editable rows of a plan or task list, in the Plan view and in a chat's draft card. */
import type { ModelSelection, ServerConfig } from "@t3tools/contracts";
import { Check, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { type Draft, type DraftRow, emptyRow, ownsList } from "./draft.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { modelChoices, selectionKey } from "./models.ts";
import { IconButton } from "./ui.tsx";

export function Rows(props: {
  readonly draft: Draft;
  readonly onChange: (rows: ReadonlyArray<DraftRow>) => void;
  readonly config: ServerConfig | null;
  readonly fallback: ModelSelection | null;
  /** Rows that already started; they can no longer change. */
  readonly started?: ReadonlySet<string> | undefined;
}) {
  const { draft } = props;
  const plan = draft.kind === "plan";
  const noun = plan ? "lane" : "task";
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const labels = new Map(modelChoices(props.config).map((choice) => [choice.key, choice.label]));
  const change = (id: string, patch: Partial<DraftRow>) =>
    props.onChange(draft.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <>
      {draft.rows.length > 0 && (
        <ul className="rows">
          {draft.rows.map((row) => {
            const selection = row.modelSelection ?? props.fallback;
            const done = props.started?.has(row.id) ?? false;
            // A row with nothing in it yet is there to be filled in.
            const shown = !done && (open[row.id] ?? !(row.name && row.instructions));
            const meta = [
              selection && (labels.get(selectionKey(selection)) ?? selection.model),
              plan && ownsList(row.owns).join(", "),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={row.id}>
                <div className="row-head">
                  <button
                    type="button"
                    className="row-toggle"
                    aria-expanded={shown}
                    disabled={done}
                    onClick={() => setOpen({ ...open, [row.id]: !shown })}
                  >
                    {done ? <Check aria-label="Started" /> : <ChevronRight aria-hidden />}
                    <span className="row-text">
                      <strong>{row.name || `Unnamed ${noun}`}</strong>
                      {!shown && row.instructions && <span>{row.instructions}</span>}
                      <span className="meta">{meta}</span>
                    </span>
                  </button>
                  {!done && (
                    <IconButton
                      label={`Remove ${noun}`}
                      onClick={() =>
                        props.onChange(draft.rows.filter((each) => each.id !== row.id))
                      }
                    >
                      <Trash2 />
                    </IconButton>
                  )}
                </div>
                {row.note && <p className="hint row-note">{row.note}</p>}
                {shown && (
                  <div className="fields">
                    <input
                      aria-label={plan ? "Lane name" : "Task name"}
                      placeholder="Name"
                      value={row.name}
                      onChange={(event) => {
                        setOpen({ ...open, [row.id]: true });
                        change(row.id, { name: event.target.value });
                      }}
                    />
                    <textarea
                      aria-label="What this agent does"
                      rows={2}
                      placeholder="What this agent does"
                      value={row.instructions}
                      onChange={(event) => {
                        setOpen({ ...open, [row.id]: true });
                        change(row.id, { instructions: event.target.value });
                      }}
                    />
                    {plan && (
                      <input
                        aria-label="Sites it owns"
                        placeholder="Sites it owns: example.com, other.org/forms"
                        value={row.owns}
                        onChange={(event) => change(row.id, { owns: event.target.value })}
                      />
                    )}
                    <ModelPicker
                      config={props.config}
                      value={selection}
                      onChange={(modelSelection) =>
                        change(row.id, { modelSelection, note: undefined })
                      }
                      needsBrowser
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className="add-row"
        onClick={() => {
          const row = emptyRow();
          setOpen({ ...open, [row.id]: true });
          props.onChange([...draft.rows, row]);
        }}
      >
        <Plus aria-hidden />
        Add {noun}
      </button>
    </>
  );
}
