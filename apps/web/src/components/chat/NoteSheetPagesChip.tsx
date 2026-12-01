import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { NoteSheetPagesReference } from "@t3tools/shared/toolOutput";
import { PenLineIcon } from "lucide-react";

import { InlineButton } from "../ui/button";
import { openNoteSheet } from "./ComposerNotesButton";
import { noteSheetPagesLabel, requestNoteSheetJump } from "./noteSheetJump";

/** "On your sheet → Page 4" on an agent's add-page step; opens the sheet on that page. */
export function NoteSheetPagesChip(props: {
  readonly environmentId: EnvironmentId;
  readonly pages: NoteSheetPagesReference;
}) {
  const { pages } = props;
  const label = noteSheetPagesLabel(pages);
  const open = () => {
    const threadRef = scopeThreadRef(props.environmentId, ThreadId.make(pages.threadId));
    requestNoteSheetJump(scopedThreadKey(threadRef), {
      pageIndex: pages.firstPageIndex,
      revision: pages.revision,
    });
    openNoteSheet(threadRef);
  };
  return (
    <span className="flex shrink-0 text-xs">
      <InlineButton
        touchTarget="padded"
        aria-label={`Open the note sheet at ${label}`}
        data-note-sheet-pages-chip=""
        onClick={(event) => {
          event.stopPropagation();
          open();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <PenLineIcon aria-hidden className="size-3" />
        On your sheet → {label}
      </InlineButton>
    </span>
  );
}
