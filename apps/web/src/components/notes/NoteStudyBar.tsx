import { CheckCheckIcon, ChevronDownIcon, LightbulbIcon, SigmaIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { STUDY_ACTIONS, type StudyAction } from "./noteStudy.logic";

const ICONS: Record<StudyAction, ReactNode> = {
  hint: <LightbulbIcon />,
  check: <CheckCheckIcon />,
  solution: <SigmaIcon />,
};

/** Hint, Check and Solution for the current page: answered in the chat unless asked for paper. */
export function NoteStudyBar(props: {
  readonly disabled: boolean;
  readonly onStudy: (action: StudyAction, onPaper: boolean) => void;
  /** Inside the full-screen toolbar rather than as its own row. */
  readonly inline?: boolean;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Study"
      className={
        props.inline ? "flex items-center gap-1" : "flex items-center gap-2 border-b px-2 py-1"
      }
    >
      {STUDY_ACTIONS.map((entry) => (
        <div key={entry.action} className="flex items-center">
          <Button
            type="button"
            size={props.inline ? "lg" : "sm"}
            variant="outline"
            title={entry.chat}
            disabled={props.disabled}
            onClick={() => props.onStudy(entry.action, false)}
          >
            {ICONS[entry.action]}
            {entry.label}
          </Button>
          {entry.paper ? (
            <Menu>
              <MenuTrigger
                disabled={props.disabled}
                render={
                  <Button
                    type="button"
                    size={props.inline ? "icon-lg" : "icon-sm"}
                    variant="ghost"
                    aria-label={`${entry.label} options`}
                  />
                }
              >
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem density="touch" onClick={() => props.onStudy(entry.action, false)}>
                  {entry.label} in the chat
                </MenuItem>
                <MenuItem density="touch" onClick={() => props.onStudy(entry.action, true)}>
                  {entry.label} on the note sheet
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      ))}
    </div>
  );
}
