import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { NoteSheetSearchResult, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useThreadShell } from "~/state/entities";
import { noteSheetSearch } from "~/state/noteSheets";
import { useEnvironmentQuery } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { openNoteSheet } from "../chat/ComposerNotesButton";
import { requestNoteSheetJump } from "../chat/noteSheetJump";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

/** Typing pauses this long before the server reads the sheets. */
const SEARCH_DELAY_MS = 300;

/** Searches every note sheet on this server and turns to the page picked. */
export function NoteSheetSearchButton({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" size="icon" variant="ghost" aria-label="Search notes" />}
      >
        <SearchIcon />
      </PopoverTrigger>
      <PopoverPopup align="start">
        <NoteSearch threadRef={threadRef} onPicked={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function NoteSearch(props: { readonly threadRef: ScopedThreadRef; readonly onPicked: () => void }) {
  const { environmentId } = props.threadRef;
  const [query, setQuery] = useState("");
  const timerRef = useRef<number | null>(null);
  return (
    <div className="flex w-72 max-w-full flex-col gap-2">
      <Input
        type="search"
        autoFocus
        aria-label="Search your note sheets"
        placeholder="Search your note sheets"
        maxLength={200}
        onChange={(event) => {
          const next = event.currentTarget.value.trim();
          if (timerRef.current !== null) window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => setQuery(next), SEARCH_DELAY_MS);
        }}
      />
      {query ? (
        <SearchHits key={query} environmentId={environmentId} query={query} {...props} />
      ) : (
        <p className="text-xs text-muted-foreground">
          Finds typed text and page titles. Handwriting is not searched.
        </p>
      )}
    </div>
  );
}

function SearchHits(props: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly query: string;
  readonly threadRef: ScopedThreadRef;
  readonly onPicked: () => void;
}) {
  const { environmentId, query } = props;
  const search = useEnvironmentQuery(noteSheetSearch({ environmentId, input: { query } }));
  const note = search.error
    ? search.error
    : !search.data
      ? "Searching…"
      : search.data.hits.length === 0
        ? "No pages match."
        : search.data.truncated
          ? "More pages match; add words to narrow it."
          : null;
  return (
    <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
      {search.data?.hits.map((hit) => (
        <SearchHit key={`${hit.threadId}:${hit.pageIndex}`} hit={hit} {...props} />
      ))}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** A match, named after its thread; a sheet whose thread is gone is not listed. */
function SearchHit(props: {
  readonly hit: NoteSheetSearchResult["hits"][number];
  readonly threadRef: ScopedThreadRef;
  readonly onPicked: () => void;
}) {
  const { hit } = props;
  const navigate = useNavigate();
  const target = scopeThreadRef(props.threadRef.environmentId, hit.threadId);
  const thread = useThreadShell(target);
  if (!thread) return null;
  const here = hit.threadId === props.threadRef.threadId;
  return (
    <button
      type="button"
      className="rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent"
      onClick={() => {
        // A sheet whose copy lacks the page fetches it, and gives up rather than turning much later.
        const expiresAt = Date.now() + 30_000;
        const request = { pageIndex: hit.pageIndex, revision: 0, expiresAt };
        requestNoteSheetJump(scopedThreadKey(target), request);
        props.onPicked();
        if (here) return;
        openNoteSheet(target);
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
      }}
    >
      <span className="block truncate text-sm font-medium">
        {hit.title ?? `Page ${hit.pageIndex + 1}`}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {here ? "This chat" : thread.title} · page {hit.pageIndex + 1}
      </span>
      <span className="line-clamp-2 text-xs text-muted-foreground">{hit.snippet}</span>
    </button>
  );
}
