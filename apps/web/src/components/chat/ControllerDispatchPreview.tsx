import { useEffect, useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { useControllerPreview, type ControllerPreview } from "./controllerPreviewStore";

const AUTO_SEND_SECONDS = 5;

export function ControllerDispatchPreviewHost() {
  const preview = useControllerPreview((state) => state.preview);
  return preview === null ? null : <PreviewDialog key={preview.id} preview={preview} />;
}

function PreviewDialog({ preview }: { preview: ControllerPreview }) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  // Touching a task stops the countdown; from then on only Send sends.
  const [held, setHeld] = useState(false);
  const [seconds, setSeconds] = useState(AUTO_SEND_SECONDS);
  const rows = preview.rows?.map((row) => ({ ...row, task: edits[row.id] ?? row.task }));
  const canSend = rows?.every((row) => row.task.trim() !== "") ?? false;
  const planned = preview.rows !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the countdown follows the wall clock
  useEffect(() => {
    if (!planned || held) return;
    const timer = setTimeout(() => {
      if (seconds > 1) setSeconds(seconds - 1);
      // Unedited here: any edit holds the countdown.
      else if (preview.rows !== null) preview.settle({ type: "send", rows: preview.rows });
    }, 1000);
    return () => clearTimeout(timer);
  }, [planned, held, seconds, preview]);

  return (
    <Dialog open onOpenChange={(open) => !open && preview.settle({ type: "cancel" })}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Split between agents</DialogTitle>
          <DialogDescription>
            {rows ? "Each agent gets only its own task." : "The local model is splitting it…"}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            {rows?.map((row) => (
              <label key={row.id} className="flex flex-col gap-1 text-sm font-medium">
                {row.label}
                <Textarea
                  value={row.task}
                  rows={3}
                  onFocus={() => setHeld(true)}
                  onChange={(event) => {
                    setHeld(true);
                    setEdits({ ...edits, [row.id]: event.target.value });
                  }}
                />
              </label>
            ))}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => preview.settle({ type: "cancel" })}>
            Cancel
          </Button>
          <Button
            disabled={!canSend}
            onClick={() => rows && preview.settle({ type: "send", rows })}
          >
            {planned && !held ? `Send (${seconds})` : "Send"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
