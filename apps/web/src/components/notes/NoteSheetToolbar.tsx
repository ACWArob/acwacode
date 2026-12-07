import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  CopyPlusIcon,
  EllipsisIcon,
  EraserIcon,
  FileDownIcon,
  FilePlus2Icon,
  GalleryHorizontalEndIcon,
  HighlighterIcon,
  HistoryIcon,
  ImagePlusIcon,
  LassoSelectIcon,
  LetterTextIcon,
  MessageSquarePlusIcon,
  MousePointer2Icon,
  MoveLeftIcon,
  MoveRightIcon,
  PaperclipIcon,
  PrinterIcon,
  RefreshCwIcon,
  ScrollTextIcon,
  PenLineIcon,
  ShrinkIcon,
  Redo2Icon,
  SlashIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  Menu,
  MenuCheckboxItem,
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
import { setNoteSheetAutoSend, useNoteSheetAutoSend } from "./noteSheetPageSource";
import type { NoteSheetSyncStatus } from "./useNoteSheetSync";

const SYNC_LABELS: Record<NoteSheetSyncStatus, string | null> = {
  synced: "Synced",
  syncing: "Syncing…",
  "not-saved": "Not saved · kept on this device, retrying",
  offline: "Offline",
  "local-only": "Sync failed · retrying",
  "no-permission": null,
};

const TOOLS: ReadonlyArray<{ tool: NoteTool; label: string; icon: ReactNode }> = [
  { tool: "pen", label: "Pen", icon: <PenLineIcon /> },
  { tool: "highlighter", label: "Highlighter", icon: <HighlighterIcon /> },
  { tool: "line", label: "Straight line", icon: <SlashIcon /> },
  { tool: "text", label: "Text", icon: <TypeIcon /> },
  { tool: "eraser", label: "Eraser", icon: <EraserIcon /> },
  { tool: "lasso", label: "Lasso select", icon: <LassoSelectIcon /> },
  { tool: "move", label: "Move", icon: <MousePointer2Icon /> },
];

const PAPERS: ReadonlyArray<{ value: PaperStyle; label: string }> = [
  { value: "blank", label: "Blank" },
  { value: "narrow", label: "Narrow ruled" },
  { value: "lined", label: "Lined" },
  { value: "wide", label: "Wide ruled" },
  { value: "grid", label: "Grid" },
  { value: "dots", label: "Dots" },
  { value: "cornell", label: "Cornell" },
];

export interface NoteSheetActions {
  readonly onTool: (tool: NoteTool) => void;
  readonly onColor: (index: number) => void;
  readonly onWidth: (index: number) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onPage: (delta: -1 | 1) => void;
  readonly onAddPage: () => void;
  readonly onMovePage: (delta: -1 | 1) => void;
  readonly onTogglePageStrip: () => void;
  readonly onDarkPaper: (dark: boolean) => void;
  readonly onDuplicatePage: () => void;
  readonly onDeletePage: () => void;
  readonly onClearPage: () => void;
  readonly onPaper: (paper: PaperStyle) => void;
  readonly onInsertImage: () => void;
  readonly onCopyPage: () => void;
  readonly onAskAboutPage: () => void;
  readonly onTypedNotes: () => void;
  readonly onAttachAllPages: () => void;
  readonly onSavePdf: () => void;
  readonly onSaveLetterPdf: () => void;
  readonly onCheatSheet: () => void;
  /** Loads the newest copy of the sheet from the server, such as ink just written on another device. */
  readonly onRefresh: () => void;
  /** Absent on a read-only device: only the iPad restores. */
  readonly onRestoreVersion?: (() => void) | undefined;
}

function ToolButton(props: {
  label: string;
  touch?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size={props.touch ? "icon-lg" : "icon"}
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
  readonly threadKey: string;
  readonly syncStatus: NoteSheetSyncStatus;
  readonly view: NoteSheetView;
  readonly tool: NoteTool;
  readonly colorIndex: number;
  readonly widthIndex: number;
  readonly busy: boolean;
  readonly pageStripOpen: boolean;
  /** A refresh from the server is in flight. */
  readonly refreshing: boolean;
  /** The last Sync tap's outcome, shown in place of the status while set. */
  readonly syncNote?: string | null;
  readonly actions: NoteSheetActions;
  /** The PDF import button, shown beside Add page. */
  readonly pdfImport?: ReactNode;
  readonly search?: ReactNode;
  /**
   * Full screen: one row that scrolls sideways, colours behind one swatch, page actions in the
   * menu, the study buttons inline, and a way out at the end.
   */
  readonly fullScreen?: {
    readonly study: ReactNode;
    readonly onExit: () => void;
  };
}) {
  const { view, actions, fullScreen } = props;
  const touch = fullScreen !== undefined;
  const autoSend = useNoteSheetAutoSend(props.threadKey);
  const palette = props.tool === "highlighter" ? HIGHLIGHTER_COLORS : NOTE_COLORS;
  const statusLabel = SYNC_LABELS[props.syncStatus];
  const syncLabel = statusLabel === null ? null : (props.syncNote ?? statusLabel);
  const refreshButton =
    syncLabel === null ? null : (
      <ToolButton
        label="Sync now: save this device's ink and load the other device's"
        touch={touch}
        disabled={props.refreshing}
        onClick={actions.onRefresh}
      >
        <RefreshCwIcon className={props.refreshing ? "animate-spin" : undefined} />
      </ToolButton>
    );
  const inkControls =
    props.tool === "eraser" || props.tool === "lasso" || props.tool === "move" ? null : (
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
            aria-label={props.tool === "text" ? `Text size ${index + 1}` : `Width ${index + 1}`}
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
    );
  const pageActions = (
    <>
      <MenuItem
        density="touch"
        onClick={actions.onAskAboutPage}
        disabled={!view.hasInk || props.busy}
      >
        <MessageSquarePlusIcon />
        Ask about this page
      </MenuItem>
      <MenuItem density="touch" onClick={actions.onSavePdf} disabled={!view.anyInk || props.busy}>
        <FileDownIcon />
        Save PDF
      </MenuItem>
    </>
  );
  return (
    <div
      className={
        fullScreen
          ? "flex items-center gap-x-1 overflow-x-auto px-2 py-0.5 [scrollbar-width:none] [&>*]:shrink-0"
          : "flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1"
      }
    >
      <div className="flex items-center" role="group" aria-label="Tool">
        {TOOLS.map((entry) => (
          <ToolButton
            key={entry.tool}
            label={entry.label}
            touch={touch}
            pressed={props.tool === entry.tool}
            onClick={() => actions.onTool(entry.tool)}
          >
            {entry.icon}
          </ToolButton>
        ))}
      </div>
      {fullScreen && inkControls ? (
        <Popover>
          <PopoverTrigger
            render={
              <Button type="button" size="icon-lg" variant="ghost" aria-label="Colour and width" />
            }
          >
            <span
              className="size-5 rounded-full ring-2 ring-border"
              style={{ backgroundColor: palette[props.colorIndex] ?? palette[0] }}
            />
          </PopoverTrigger>
          <PopoverPopup align="start">{inkControls}</PopoverPopup>
        </Popover>
      ) : (
        inkControls
      )}
      <div className="flex items-center" role="group" aria-label="History">
        <ToolButton label="Undo" touch={touch} disabled={!view.canUndo} onClick={actions.onUndo}>
          <Undo2Icon />
        </ToolButton>
        <ToolButton label="Redo" touch={touch} disabled={!view.canRedo} onClick={actions.onRedo}>
          <Redo2Icon />
        </ToolButton>
      </div>
      <div className="flex items-center" role="group" aria-label="Pages">
        <ToolButton
          label="Previous page"
          touch={touch}
          disabled={view.current === 0}
          onClick={() => actions.onPage(-1)}
        >
          <ChevronLeftIcon />
        </ToolButton>
        <span className="min-w-14 text-center text-sm tabular-nums" aria-live="polite">
          Page {view.current + 1} / {view.count}
        </span>
        {view.title ? (
          <span className="ml-2 max-w-28 truncate text-sm text-muted-foreground">{view.title}</span>
        ) : null}
        <ToolButton
          label="Next page"
          touch={touch}
          disabled={view.current >= view.count - 1}
          onClick={() => actions.onPage(1)}
        >
          <ChevronRightIcon />
        </ToolButton>
        <ToolButton label="Add page" touch={touch} onClick={actions.onAddPage}>
          <FilePlus2Icon />
        </ToolButton>
        {fullScreen ? null : (
          <>
            <ToolButton
              label={props.pageStripOpen ? "Hide pages" : "Show pages"}
              pressed={props.pageStripOpen}
              onClick={actions.onTogglePageStrip}
            >
              <GalleryHorizontalEndIcon />
            </ToolButton>
            {props.pdfImport}
            {props.search}
          </>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                size={touch ? "icon-lg" : "icon"}
                variant="ghost"
                aria-label="Page menu"
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {fullScreen ? pageActions : null}
            <MenuItem density="touch" onClick={actions.onCopyPage} disabled={!view.hasInk}>
              <ClipboardCopyIcon />
              Copy page
            </MenuItem>
            <MenuItem
              density="touch"
              onClick={actions.onTypedNotes}
              disabled={!view.hasInk || props.busy}
            >
              <LetterTextIcon />
              Convert to typed notes
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onAttachAllPages} disabled={!view.anyInk}>
              <PaperclipIcon />
              Attach all pages
            </MenuItem>
            <MenuItem
              density="touch"
              onClick={actions.onCheatSheet}
              disabled={!view.anyInk || props.busy}
            >
              <ScrollTextIcon />
              Make cheat sheet
            </MenuItem>
            <MenuItem
              density="touch"
              onClick={actions.onSaveLetterPdf}
              disabled={!view.hasInk || props.busy}
            >
              <PrinterIcon />
              Save page as letter PDF
            </MenuItem>
            <MenuCheckboxItem
              checked={autoSend}
              onCheckedChange={(checked) => setNoteSheetAutoSend(props.threadKey, checked)}
            >
              Send this page with my messages
            </MenuCheckboxItem>
            <MenuItem density="touch" onClick={actions.onInsertImage} disabled={props.busy}>
              <ImagePlusIcon />
              Insert image
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onDuplicatePage}>
              <CopyPlusIcon />
              Duplicate page
            </MenuItem>
            <MenuItem
              density="touch"
              onClick={() => actions.onMovePage(-1)}
              disabled={view.current === 0}
            >
              <MoveLeftIcon />
              Move page left
            </MenuItem>
            <MenuItem
              density="touch"
              onClick={() => actions.onMovePage(1)}
              disabled={view.current >= view.count - 1}
            >
              <MoveRightIcon />
              Move page right
            </MenuItem>
            <MenuItem density="touch" onClick={actions.onClearPage} disabled={!view.canClear}>
              <EraserIcon />
              Clear page
            </MenuItem>
            <MenuItem density="touch" variant="destructive" onClick={actions.onDeletePage}>
              <Trash2Icon />
              Delete page
            </MenuItem>
            {actions.onRestoreVersion ? (
              <MenuItem density="touch" onClick={actions.onRestoreVersion}>
                <HistoryIcon />
                Restore earlier version
              </MenuItem>
            ) : null}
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
              <MenuCheckboxItem checked={view.dark} onCheckedChange={actions.onDarkPaper}>
                Dark paper
              </MenuCheckboxItem>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      </div>
      {fullScreen ? (
        <>
          {fullScreen.study}
          {syncLabel && (props.syncStatus !== "synced" || props.syncNote) ? (
            <span className="px-1 text-xs text-muted-foreground" aria-live="polite">
              {syncLabel}
            </span>
          ) : null}
          {refreshButton}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ms-auto shrink-0"
            onClick={fullScreen.onExit}
          >
            <ShrinkIcon />
            Exit full screen
          </Button>
        </>
      ) : (
        <div className="ms-auto flex items-center gap-1">
          {syncLabel ? (
            <span className="px-1 text-xs text-muted-foreground" aria-live="polite">
              {syncLabel}
            </span>
          ) : null}
          {refreshButton}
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
      )}
    </div>
  );
}

/** Full screen with the toolbar tucked: pen, eraser and pages stay one tap away over the paper. */
export function NoteSheetQuickStrip(props: {
  readonly view: NoteSheetView;
  readonly tool: NoteTool;
  readonly actions: Pick<NoteSheetActions, "onTool" | "onPage">;
  readonly onShowTools: () => void;
  readonly onExit: () => void;
}) {
  const { view, actions } = props;
  return (
    <div
      role="toolbar"
      aria-label="Quick tools"
      className="flex items-center gap-0.5 rounded-full border bg-background/95 px-1 py-0.5 shadow-sm"
    >
      {TOOLS.filter((entry) => entry.tool === "pen" || entry.tool === "eraser").map((entry) => (
        <Button
          key={entry.tool}
          type="button"
          size="icon-lg"
          variant={props.tool === entry.tool ? "secondary" : "ghost"}
          aria-label={entry.label}
          title={entry.label}
          aria-pressed={props.tool === entry.tool}
          onClick={() => actions.onTool(entry.tool)}
        >
          {entry.icon}
        </Button>
      ))}
      <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
      <Button
        type="button"
        size="icon-lg"
        variant="ghost"
        aria-label="Previous page"
        disabled={view.current === 0}
        onClick={() => actions.onPage(-1)}
      >
        <ChevronLeftIcon />
      </Button>
      <span className="min-w-10 text-center text-xs tabular-nums" aria-live="polite">
        {view.current + 1} / {view.count}
      </span>
      <Button
        type="button"
        size="icon-lg"
        variant="ghost"
        aria-label="Next page"
        disabled={view.current >= view.count - 1}
        onClick={() => actions.onPage(1)}
      >
        <ChevronRightIcon />
      </Button>
      <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
      <Button
        type="button"
        size="icon-lg"
        variant="ghost"
        aria-label="Show all tools"
        title="Show all tools"
        onClick={props.onShowTools}
      >
        <ChevronDownIcon />
      </Button>
      <Button
        type="button"
        size="icon-lg"
        variant="ghost"
        aria-label="Exit full screen"
        title="Exit full screen"
        onClick={props.onExit}
      >
        <ShrinkIcon />
      </Button>
    </div>
  );
}
