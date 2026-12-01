import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { ExpandIcon, ShrinkIcon } from "lucide-react";
import { useEffect } from "react";

import { shortcutLabelForCommand } from "~/keybindings";
import { rightPanelHostRef, selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { primaryServerKeybindingsAtom } from "~/state/server";
import {
  offerStudyFocusTip,
  toggleStudyFocusMode,
  useStudyFocusModeActive,
} from "~/studyFocusMode";
import { Toggle } from "../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Enters and leaves focus mode from the thread header; it stays in the header while focused. */
export function StudyFocusModeButton(props: { readonly threadRef: ScopedThreadRef }) {
  const active = useStudyFocusModeActive();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "focusMode.toggle");
  const notesOpen = useRightPanelStore(
    (state) =>
      selectActiveRightPanel(state.byThreadKey, rightPanelHostRef(props.threadRef)) === "notes",
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the notes panel opens from many paths (pencil, voice, palette, agents); the one-time tip toast follows it opening
  useEffect(() => {
    if (notesOpen) offerStudyFocusTip();
  }, [notesOpen]);
  const label = active ? "Exit focus mode" : "Focus mode";
  return (
    <span className="flex shrink-0 [-webkit-app-region:no-drag] max-sm:hidden">
      <Tooltip>
        <TooltipTrigger
          render={
            <Toggle
              pressed={active}
              onPressedChange={toggleStudyFocusMode}
              aria-label={label}
              data-study-focus-toggle=""
              variant="ghost"
              size="sm"
            >
              {active ? <ShrinkIcon className="size-4" /> : <ExpandIcon className="size-4" />}
            </Toggle>
          }
        />
        <TooltipPopup side="bottom">
          {label}
          {shortcut ? ` (${shortcut})` : ""}
        </TooltipPopup>
      </Tooltip>
    </span>
  );
}
