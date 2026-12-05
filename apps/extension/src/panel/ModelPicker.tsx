/**
 * The agent and model picker of every composer and lane: a short list of pinned models, a search
 * across all of them, and the rest folded away.
 */
import type { ModelSelection, ServerConfig } from "@t3tools/contracts";
import { ChevronDown, ChevronRight, Search, Star } from "lucide-react";
import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";

import { setStar, useModelPrefs } from "./modelPrefs.ts";
import {
  byProvider,
  defaultSelection,
  type ModelChoice,
  modelChoices,
  pinnedKeys,
  searchModels,
  selectionKey,
  shortList,
} from "./models.ts";
import { ProviderIcon } from "./ProviderIcon.tsx";

function Badges({ choice }: { readonly choice: ModelChoice }) {
  return (
    <>
      {choice.free && <span className="tag">free</span>}
      {choice.local && <span className="tag">local</span>}
      {choice.chatOnly && <span className="tag">chat only</span>}
    </>
  );
}

/** Up and down walk from the search field through the models. */
function walk(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>("input, .model:enabled, .all"),
  ];
  const focused = document.activeElement as HTMLElement;
  // From a star, move as if from its model.
  const from = focused.closest("li")?.querySelector<HTMLElement>(".model") ?? focused;
  const next = stops.indexOf(from) + (event.key === "ArrowDown" ? 1 : -1);
  stops[(next + stops.length) % stops.length]?.focus();
}

export function ModelPicker(props: {
  readonly config: ServerConfig | null;
  readonly value: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
  /** Tasks and lanes act in the browser, so chat-only models cannot be picked for them. */
  readonly needsBrowser?: boolean;
}) {
  const id = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const prefs = useModelPrefs();
  const choices = useMemo(() => modelChoices(props.config), [props.config]);
  const key = props.value ? selectionKey(props.value) : "";
  const current = choices.find((choice) => choice.key === key);
  const name = current?.label ?? (props.value ? `${props.value.model} (not available)` : null);

  const blocked = (choice: ModelChoice) => props.needsBrowser === true && choice.chatOnly;
  const pick = (choice: ModelChoice) => {
    if (blocked(choice)) return;
    props.onChange(choice.selection);
    sheet.current?.hidePopover();
  };

  const list = () => {
    const pinned = pinnedKeys(choices, prefs.stars);
    const usual = defaultSelection(props.config);
    const row = (choice: ModelChoice, among?: ReadonlyArray<ModelChoice>) => {
      const starred = pinned.has(choice.key);
      // The short list names a route only to tell two of one name apart.
      const route =
        !among || among.some((other) => other !== choice && other.label === choice.label);
      return (
        <li key={choice.key}>
          <button
            type="button"
            className="model"
            aria-current={choice.key === key || undefined}
            disabled={blocked(choice)}
            onClick={() => pick(choice)}
          >
            <ProviderIcon choice={choice} />
            <span className="name">{choice.label}</span>
            {route && choice.source && <span className="source">{choice.source}</span>}
            {usual && choice.key === selectionKey(usual) && <span className="source">default</span>}
            <span className="grow" />
            <Badges choice={choice} />
          </button>
          <button
            type="button"
            className="icon star"
            aria-pressed={starred}
            aria-label={`${starred ? "Unpin" : "Pin"} ${choice.label}`}
            onClick={() => {
              // Unpinning takes the row out of the short list, and focus with it.
              if (starred && among && choice.key !== key) {
                sheet.current?.querySelector("input")?.focus();
              }
              void setStar(choice.key, !starred);
            }}
          >
            <Star />
          </button>
        </li>
      );
    };
    const grouped = (groups: ReturnType<typeof byProvider>, among?: ReadonlyArray<ModelChoice>) =>
      groups.map((group) => (
        <section key={group.label}>
          <h3>
            <ProviderIcon choice={group.choices[0]!} />
            {group.label}
          </h3>
          <ul>{group.choices.map((choice) => row(choice, among))}</ul>
        </section>
      ));
    const found = query.trim() ? searchModels(choices, pinned, query) : null;
    return (
      <>
        <label className="search">
          <Search aria-hidden />
          <input
            autoFocus
            aria-label="Search models"
            placeholder="Search all models"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // The picker sits inside the composer's form, which Enter would otherwise send.
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              // Only the top hit: skipping a blocked one could land on a paid route.
              if (found?.[0]) pick(found[0]);
            }}
          />
        </label>
        <div className="models">
          {found ? (
            <>
              <ul>{found.map((choice) => row(choice))}</ul>
              {found.length === 0 && <p className="hint">No model matches “{query}”.</p>}
            </>
          ) : (
            <>
              {grouped(
                shortList(choices, pinned, key),
                choices.filter((choice) => pinned.has(choice.key) || choice.key === key),
              )}
              <button
                type="button"
                className="all"
                aria-expanded={all}
                onClick={() => setAll(!all)}
              >
                <ChevronRight aria-hidden />
                All models
                <span className="source">{choices.length}</span>
              </button>
              {all && grouped(byProvider(choices))}
            </>
          )}
        </div>
      </>
    );
  };

  return (
    <>
      <button
        type="button"
        className="agent"
        aria-label={`Agent and model: ${name ?? "none"}`}
        aria-haspopup="dialog"
        popoverTarget={id}
      >
        {current && <ProviderIcon choice={current} />}
        <span className="name">{name ?? "No agent available"}</span>
        {current?.free && <span className="tag">free</span>}
        <ChevronDown aria-hidden />
      </button>
      <div
        ref={sheet}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Choose an agent and model"
        className="picker"
        onKeyDown={walk}
        onToggle={(event) => {
          const shown = event.newState === "open";
          setOpen(shown);
          if (!shown) {
            setQuery("");
            setAll(false);
          }
        }}
      >
        {open && list()}
      </div>
    </>
  );
}
