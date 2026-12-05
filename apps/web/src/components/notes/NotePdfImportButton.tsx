import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { FilePlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { noteSheetSavePdf } from "../../state/noteSheets";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { importPdfForNotes } from "./notePdfSource";

/** Picks a PDF, saves it to the project's `notes/` folder, and hands back its path and page count. */
export function NotePdfImportButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onImported: (result: {
    path: string;
    pageCount: number;
    pageSizes: Array<{ width: number; height: number }>;
  }) => void;
  readonly disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const canSave = useAtomValue(noteSheetSavePdf.permissionAtom(props.threadRef.environmentId));
  const label = canSave ? "Open PDF to mark up" : "Opening a PDF needs file access to this project";
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          setImporting(true);
          void importPdfForNotes({ threadRef: props.threadRef, file }).then((result) => {
            setImporting(false);
            if (result.ok) props.onImported(result);
            else
              toastManager.add({
                type: "error",
                title: "Couldn't open the PDF",
                description: result.message,
              });
          });
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={label}
        title={label}
        disabled={props.disabled || importing || !canSave}
        onClick={() => inputRef.current?.click()}
      >
        <FilePlusIcon />
      </Button>
    </>
  );
}
