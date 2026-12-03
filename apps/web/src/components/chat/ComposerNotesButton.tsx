import type { ScopedThreadRef } from "@t3tools/contracts";
import { PenLineIcon } from "lucide-react";

import { readDeviceLayout } from "~/hooks/useDeviceLayout";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { rightPanelHostRef, selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * Opens the note sheet. A phone's or narrow window's panel sheet is too thin to write in, so it
 * opens maximized there; an iPad's slide-over is wide enough.
 */
export function openNoteSheet(threadRef: ScopedThreadRef): void {
  const store = useRightPanelStore.getState();
  store.open(threadRef, "notes");
  if (
    readDeviceLayout() !== "tablet" &&
    window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches
  ) {
    store.setMaximized(rightPanelHostRef(threadRef), true);
  }
}

/** Shows or hides the note sheet beside the chat. */
export function ComposerNotesButton(props: { threadRef: ScopedThreadRef }) {
  const open = useRightPanelStore(
    (state) =>
      selectActiveRightPanel(state.byThreadKey, rightPanelHostRef(props.threadRef)) === "notes",
  );
  const label = open ? "Hide the note sheet" : "Open the note sheet beside the chat";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant={open ? "secondary" : "ghost"}
            aria-label={label}
            aria-pressed={open}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() =>
              open
                ? useRightPanelStore.getState().toggle(props.threadRef, "notes")
                : openNoteSheet(props.threadRef)
            }
            className="shrink-0"
          >
            <PenLineIcon />
          </Button>
        }
      />
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
