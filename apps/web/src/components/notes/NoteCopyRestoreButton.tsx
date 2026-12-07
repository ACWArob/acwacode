import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isSheetWriterDevice } from "./liveSnapshot.logic";
import { noteSheetRestoreCopy } from "../../state/noteSheets";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** Merges the sheet copy kept when this page was sent back into the sheet; open sheets reload. */
export function NoteCopyRestoreButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly copyId: string;
}) {
  const { environmentId, threadId } = props.threadRef;
  const canRestore = useAtomValue(noteSheetRestoreCopy.permissionAtom(environmentId));
  const [restoring, setRestoring] = useState(false);
  // Only the iPad changes the sheet, so only it restores.
  if (!canRestore || !isSheetWriterDevice(navigator.userAgent, navigator.maxTouchPoints)) {
    return null;
  }
  const restore = async () => {
    setRestoring(true);
    const result = await runAtomCommand(appAtomRegistry, noteSheetRestoreCopy, {
      environmentId,
      input: { threadId, copyId: props.copyId },
    });
    setRestoring(false);
    if (result._tag === "Failure") return;
    toastManager.add({
      type: "success",
      title: "Copy restored",
      description: "Its writing is back on the sheet. Nothing written since was removed.",
    });
  };
  return (
    <Button size="micro" variant="outline" disabled={restoring} onClick={() => void restore()}>
      {restoring ? "Restoring…" : "Restore this copy"}
    </Button>
  );
}
