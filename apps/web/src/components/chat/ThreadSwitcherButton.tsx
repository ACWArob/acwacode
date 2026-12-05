import { ArrowLeftRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { ThreadPicker } from "./CallScreen";

/** The phone header's way to another chat: recent chats and search in a bottom sheet. */
export function ThreadSwitcherButton(props: { readonly threadId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <Button
        aria-label="Switch chat"
        className="shrink-0"
        size="icon"
        variant="ghost"
        onClick={() => setOpen(true)}
      >
        <ArrowLeftRightIcon />
      </Button>
      <SheetPopup side="bottom">
        <SheetHeader>
          <SheetTitle>Switch chat</SheetTitle>
        </SheetHeader>
        <div className="flex h-[65dvh] min-h-0 flex-col pb-safe">
          <ThreadPicker
            autoFocus={false}
            currentThreadId={props.threadId}
            onPicked={() => setOpen(false)}
          />
        </div>
      </SheetPopup>
    </Sheet>
  );
}
