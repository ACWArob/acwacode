import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { noteSheetHistory, noteSheetRestore } from "../../state/noteSheets";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";

/** Lists the server's kept versions of a sheet and saves one back as the newest. */
export function NoteSheetHistoryDialog(props: {
  readonly threadRef: ScopedThreadRef;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Called after a restore is saved, so the open sheet reloads it. */
  readonly onRestored: () => void;
}) {
  const { environmentId, threadId } = props.threadRef;
  const canRestore = useAtomValue(noteSheetRestore.permissionAtom(environmentId));
  const history = useEnvironmentQuery(
    props.open ? noteSheetHistory({ environmentId, input: { threadId } }) : null,
  );
  const [restoring, setRestoring] = useState<number | null>(null);

  const restore = async (revision: number) => {
    setRestoring(revision);
    const result = await runAtomCommand(appAtomRegistry, noteSheetRestore, {
      environmentId,
      input: { threadId, revision },
    });
    setRestoring(null);
    if (result._tag === "Failure") return;
    toastManager.add({ type: "success", title: "Earlier version restored" });
    props.onRestored();
    props.onOpenChange(false);
  };

  const versions = history.data?.versions ?? [];
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Restore earlier version</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <p className="mb-2 text-sm text-muted-foreground">
            Restoring adds that version's writing back. Nothing on the sheet now is removed.
          </p>
          {history.isPending && versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No earlier versions are kept yet.</p>
          ) : (
            <ul className="space-y-1" aria-label="Earlier versions">
              {versions.map((version) => (
                <li key={version.revision} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm">
                    {new Date(version.savedAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    <span className="text-muted-foreground">
                      {" · "}
                      {version.pageCount} {version.pageCount === 1 ? "page" : "pages"}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canRestore || restoring !== null}
                    onClick={() => void restore(version.revision)}
                  >
                    {restoring === version.revision ? "Restoring…" : "Restore"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
