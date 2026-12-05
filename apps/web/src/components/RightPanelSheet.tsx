import { type ReactNode } from "react";

import { useDeviceLayout } from "../hooks/useDeviceLayout";
import { cn } from "../lib/utils";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
}) {
  const layout = useDeviceLayout();
  const tablet = layout === "tablet";
  return (
    <Sheet
      open={props.open}
      onOpenChange={(open) => {
        if (!open) {
          props.onClose();
        }
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        className={cn(
          "w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]",
          // An iPad writes on its note sheet in here.
          tablet && "w-[min(72vw,44rem)] max-w-[44rem] max-[760px]:w-[min(88vw,44rem)]",
        )}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Workspace panel</SheetTitle>
        </SheetHeader>
        {layout === "desktop" ? (
          props.children
        ) : (
          // Keeps the panel clear of the status bar, notch and home indicator.
          <div className="flex min-h-0 flex-1 flex-col pt-safe pr-safe pb-safe">
            {props.children}
          </div>
        )}
      </SheetPopup>
    </Sheet>
  );
}
