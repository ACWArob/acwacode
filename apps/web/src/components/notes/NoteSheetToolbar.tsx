import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  CopyPlusIcon,
  EllipsisIcon,
  EraserIcon,
  FileDownIcon,
  FilePlus2Icon,
  HighlighterIcon,
  MessageSquarePlusIcon,
  PaperclipIcon,
  PenLineIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import {
  HIGHLIGHTER_COLORS,
  NOTE_COLORS,
  NOTE_WIDTHS,
  type NoteSheetView,
  type NoteTool,
  type PaperStyle,
} from "./NoteSheet.logic";

const TOOLS: ReadonlyArray<{ tool: NoteTool; label: string; icon: ReactNode }> = [
  { tool: "pen", label: "Pen", icon: <PenLineIcon /> },
  { tool: "highlighter", label: "Highlighter", icon: <HighlighterIcon /> },
  { tool: "eraser", label: "Eraser", icon: <EraserIcon /> },
];

const PAPERS: ReadonlyArray<{ value: PaperStyle; label: string }> = [
  { value: "blank", label: "Blank" },
  { value: "lined", label: "Lined" },
  { value: "grid", label: "Grid" },
];

export interface NoteSheetActions {
  readonly onTool: (tool: NoteTool) => void;
  readonly onColor: (index: number) => void;
  readonly onWidth: (index: number) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onPage: (delta: -1 | 1) => void;
  readonly onAddPage: () => void;
  readonly onDuplicatePage: () => void;
  readonly onDeletePage: () => void;
  readonly onClearPage: () => void;
  readonly onPaper: (paper: PaperStyle) => void;
  readonly onCopyPage: () => void;
  readonly onAskAboutPage: () => void;
  readonly onAttachAllPages: () => void;
  readonly onSavePdf: () => void;
}

function ToolButton(props: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant={props.pressed ? "secondary" : "ghost"}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
}

export function NoteSheetToolbar(props: {
  readonly view: NoteSheetView;
  readonly tool: NoteTool;
  readonly colorIndex: number;
  readonly widthIndex: number;
  readonly busy: boolean;
  readonly actions: NoteSheetActions;
}) {
  const { view, actions } = props;
  const palette = props.tool === "highlighter" ? HIGHLIGHTER_COLORS : NOTE_COLORS;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1">
      <div className="flex items-center" role="group" aria-label="Tool">
        {TOOLS.map((entry) => (
          <ToolButton
            key={entry.tool}
            label={entry.label}
            pressed={props.tool === entry.tool}
            onClick={() => actions.onTool(entry.tool)}
          >
            {entry.icon}
          </ToolButton>
        ))}
      </div>
      {props.tool === "eraser" ? null : (
        <div className="flex items-center" role="group" aria-label="Colour and width">
          {palette.map((color, index) => (
            <button
              key={color}
              type="button"
              aria-label={`Colour ${index + 1}`}
              aria-pressed={props.colorIndex === index}
              className="flex size-9 items-center justify-center rounded-md pointer-coarse:size-11"
              onClick={() => actions.onColor(index)}
            >
              <span
                className={
                  props.colorIndex === index
                    ? "size-5 rounded-full ring-2 ring-foreground ring-offset-2 ring-offset-background"
                    : "size-5 rounded-full"
                }
                style={{ backgroundColor: color }}
              />
            </button>
          ))}
          {NOTE_WIDTHS.map((width, index) => (
            <button
              key={width}
              type="button"
              aria-label={`Width ${index + 1}`}
              aria-pressed={props.widthIndex === index}
              className={
                props.widthIndex === index
                  ? "flex size-9 items-center justify-center rounded-md bg-secondary pointer-coarse:size-11"
                  : "flex size-9 items-center justify-center rounded-md pointer-coarse:size-11"
              }
              onClick={() => actions.onWidth(index)}
            >
              <span
                className="rounded-full bg-foreground"
                style={{ width: 3 + index * 4, height: 3 + index * 4 }}
              />
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center" role="group" aria-label="History">
        <ToolButton label="Undo" disabled={!view.canUndo} onClick={actions.onUndo}>
          <Undo2Icon />
        </ToolButton>
        <ToolButton label="Redo" disabled={!view.canRedo} onClick={actions.onRedo}>
          <Redo2Icon />
        </ToolButton>
      </div>
      <div className="flex items-center" role="group" aria-label="Pages">
        <ToolButton
          label="Previous page"
          disabled={view.current === 0}
          onClick={() => actions.onPage(-1)}
        >
          <ChevronLeftIcon />
        </ToolButton>
        <span className="min-w-14 text-center text-sm tabular-nums" aria-live="polite">
          Page {view.current + 1} / {view.count}
        </span>
        <ToolButton
          label="Next page"
          disabled={view.current >= view.count - 1}
          onClick={() => actions.onPage(1)}
        >
          <ChevronRightIcon />
        </ToolButton>
        <ToolButton label="Add page" onClick={actions.onAddPage}>
          <FilePlus2Icon />
        </ToolButton>
        <Menu>
          <MenuTrigger
            render={<Button type="button" size="icon" variant="ghost" aria-label="Page menu" />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem density="touch" onClick={actions.onCopyPage} disabled={!view.hasInk}>
              <ClipboardCopyIcon />
              Copy page
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onAttachAllPages} disabled={!view.anyInk}>
              <PaperclipIcon />
              Attach all pages
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onDuplicatePage}>
              <CopyPlusIcon />
              Duplicate page
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onClearPage} disabled={!view.hasInk}>
              <EraserIcon />
              Clear page
            </MenuItem>
            <MenuItem density="touch" variant="destructive" onClick={actions.onDeletePage}>
              <Trash2Icon />
              Delete page
            </MenuItem>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>Paper</MenuGroupLabel>
              <MenuRadioGroup
                value={view.paper}
                onValueChange={(value: PaperStyle) => actions.onPaper(value)}
              >
                {PAPERS.map((paper) => (
                  <MenuRadioItem key={paper.value} value={paper.value}>
                    {paper.label}
                    <MenuRadioItemIndicator />
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      </div>
      <div className="ms-auto flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!view.hasInk || props.busy}
          onClick={actions.onAskAboutPage}
        >
          <MessageSquarePlusIcon />
          Ask about this page
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!view.anyInk || props.busy}
          onClick={actions.onSavePdf}
        >
          <FileDownIcon />
          Save PDF
        </Button>
      </div>
    </div>
  );
}
