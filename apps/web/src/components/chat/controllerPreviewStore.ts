import { create } from "zustand";

import type { ControllerRow } from "./controllerDispatch.logic";

export type ControllerPreviewOutcome =
  | { readonly type: "send"; readonly rows: ReadonlyArray<ControllerRow> }
  | { readonly type: "cancel" }
  | { readonly type: "unavailable" };

export interface ControllerPreview {
  readonly id: number;
  /** Null while the local controller is still splitting. */
  readonly rows: ReadonlyArray<ControllerRow> | null;
  readonly settle: (outcome: ControllerPreviewOutcome) => void;
}

export const useControllerPreview = create<{ readonly preview: ControllerPreview | null }>(() => ({
  preview: null,
}));

let nextId = 0;

/** Shows the split for editing and resolves with what the user, or the countdown, decided. */
export function openControllerPreview(
  plan: Promise<ReadonlyArray<ControllerRow> | null>,
): Promise<ControllerPreviewOutcome> {
  useControllerPreview.getState().preview?.settle({ type: "cancel" });
  const id = ++nextId;
  const isOpen = () => useControllerPreview.getState().preview?.id === id;
  return new Promise((resolve) => {
    const settle = (outcome: ControllerPreviewOutcome) => {
      if (!isOpen()) return;
      useControllerPreview.setState({ preview: null });
      resolve(outcome);
    };
    useControllerPreview.setState({ preview: { id, rows: null, settle } });
    void plan.then((rows) => {
      if (!isOpen()) return;
      if (rows === null) settle({ type: "unavailable" });
      else useControllerPreview.setState({ preview: { id, rows, settle } });
    });
  });
}
