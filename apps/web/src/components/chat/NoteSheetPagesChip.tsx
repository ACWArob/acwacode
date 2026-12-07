import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { NoteSheetPagesReference } from "@t3tools/shared/toolOutput";
import { PenLineIcon } from "lucide-react";

import { InlineButton } from "../ui/button";
import { openNoteSheet } from "./ComposerNotesButton";
import { requestAgentPagesView } from "../notes/noteSheetAgentPages";
import { noteSheetPagesLabel } from "./noteSheetJump";

/** "Agent pages → Page 4" on an agent's add-page step; opens the agent pages on that page. */
export function NoteSheetPagesChip(props: {
  readonly environmentId: EnvironmentId;
  readonly pages: NoteSheetPagesReference;
}) {
  const { pages } = props;
  const label = noteSheetPagesLabel(pages);
  const open = () => {
    const threadRef = scopeThreadRef(props.environmentId, ThreadId.make(pages.threadId));
    requestAgentPagesView(scopedThreadKey(threadRef), pages.firstPageIndex);
    openNoteSheet(threadRef);
  };
  return (
    <span className="flex shrink-0 text-xs">
      <InlineButton
        touchTarget="padded"
        aria-label={`Open agent pages at ${label}`}
        data-note-sheet-pages-chip=""
        onClick={(event) => {
          event.stopPropagation();
          open();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <PenLineIcon aria-hidden className="size-3" />
        Agent pages → {label}
      </InlineButton>
    </span>
  );
}
