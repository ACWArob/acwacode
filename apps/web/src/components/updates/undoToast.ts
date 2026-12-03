import { toastManager } from "../ui/toast";

const UNDO_MS = 4000;

/** A toast offering Undo for four seconds. `commit` runs only if the offer lapses. */
export function undoToast({
  title,
  undo,
  commit,
}: {
  title: string;
  undo: () => void;
  commit?: () => void;
}) {
  let open = true;
  const settle = (then: (() => void) | undefined) => {
    if (!open) return;
    open = false;
    clearTimeout(timer);
    toastManager.close(id);
    then?.();
  };
  // The toast's own timer pauses on hover and blur, which would leave Undo up after sending.
  const id = toastManager.add({
    title,
    timeout: 0,
    actionProps: { children: "Undo", onClick: () => settle(undo) },
  });
  const timer = setTimeout(() => settle(commit), UNDO_MS);
}
