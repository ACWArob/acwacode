import { useSyncExternalStore } from "react";

import { keyboardViewportHeight } from "../lib/softwareKeyboard";

const read = () => keyboardViewportHeight(window);

const subscribe = (onChange: () => void) => {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const onResize = () => {
    // iOS pans the page to reveal the field; the shortened app needs no pan, a sheet over it does.
    const inSheet = document.activeElement?.closest(
      '[role="dialog"]:not([data-app-modal], [data-keyboard-fit])',
    );
    if (read() !== null && !inSheet) window.scrollTo(0, 0);
    onChange();
  };
  viewport.addEventListener("resize", onResize);
  return () => viewport.removeEventListener("resize", onResize);
};

const never = () => () => {};
const none = () => null;

/** The app's height while a touch device's keyboard covers it; null otherwise. */
export function useKeyboardViewportHeight(enabled: boolean): number | null {
  return useSyncExternalStore(enabled ? subscribe : never, enabled ? read : none, none);
}
