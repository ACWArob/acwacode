import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { useThreadShell } from "~/state/entities";
import { noteSheetRecent } from "~/state/noteSheets";
import { useEnvironmentQuery } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { Button } from "../ui/button";
import { openNoteSheet } from "./ComposerNotesButton";
import { requestNoteSheetBlankPage } from "./noteSheetJump";

/** The side panel's Notes row on touch and narrow layouts: New note, then recent note sheets. */
export function RightPanelNotes(props: { threadRef: ScopedThreadRef }) {
  const touch = useMediaQuery({ pointer: "coarse" });
  const narrow = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  return touch || narrow ? <NotesRow threadRef={props.threadRef} /> : null;
}

function NotesRow({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { environmentId } = threadRef;
  const recent = useEnvironmentQuery(noteSheetRecent({ environmentId, input: {} }));
  return (
    <section
      aria-label="Notes"
      className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1.5"
    >
      <span className="text-xs font-medium text-muted-foreground">Notes</span>
      <Button
        size="sm"
        onClick={() => {
          requestNoteSheetBlankPage(scopedThreadKey(threadRef));
          openNoteSheet(threadRef);
        }}
      >
        <PlusIcon />
        New note
      </Button>
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
        {recent.data?.sheets.map((sheet) => (
          <RecentNote
            key={sheet.threadId}
            threadRef={scopeThreadRef(environmentId, sheet.threadId)}
            updatedAt={sheet.updatedAt}
          />
        ))}
      </div>
    </section>
  );
}

/** Notes are named after their thread; a sheet whose thread is gone is not listed. */
function RecentNote(props: { threadRef: ScopedThreadRef; updatedAt: string }) {
  const navigate = useNavigate();
  const thread = useThreadShell(props.threadRef);
  if (!thread) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        openNoteSheet(props.threadRef);
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(props.threadRef),
        });
      }}
    >
      <span className="max-w-40 truncate">{thread.title}</span>
      <span className="text-muted-foreground">{formatRelativeTimeLabel(props.updatedAt)}</span>
    </Button>
  );
}
