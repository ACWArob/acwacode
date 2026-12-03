const HOLD_MS = 500;
const SLOP_PX = 10;

type PressEvent = Event & {
  readonly pointerType?: string;
  readonly clientX?: number;
  readonly clientY?: number;
};

const contextMenuEvent = (x: number, y: number): Event =>
  new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y });

/**
 * iOS never sends `contextmenu` for a long press, so rows marked `data-long-press` get one from
 * here and keep a single menu handler for mouse and touch. Returns the way to stop.
 */
export function startLongPressContextMenu(
  root: EventTarget,
  createMenuEvent: (x: number, y: number) => Event = contextMenuEvent,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let origin = { x: 0, y: 0 };
  let opened = false;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const down = (event: PressEvent) => {
    cancel();
    opened = false;
    if (event.pointerType === "mouse") return;
    const row = (event.target as Partial<Element> | null)?.closest?.("[data-long-press]");
    if (!row) return;
    const target = event.target as EventTarget;
    origin = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
    timer = setTimeout(() => {
      timer = null;
      opened = true;
      target.dispatchEvent(createMenuEvent(origin.x, origin.y));
    }, HOLD_MS);
  };
  const move = (event: PressEvent) => {
    const distance = Math.hypot((event.clientX ?? 0) - origin.x, (event.clientY ?? 0) - origin.y);
    if (distance > SLOP_PX) cancel();
  };
  // Android sends its own; one menu is enough.
  const nativeMenu = (event: Event) => {
    if (event.isTrusted) cancel();
  };
  // Lifting the finger must not send the mouse events that close the menu or open the row.
  const touchEnd = (event: Event) => {
    if (opened) event.preventDefault();
  };
  const click = (event: Event) => {
    if (!opened) return;
    opened = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const listeners = [
    ["pointerdown", down],
    ["pointermove", move],
    ["pointerup", cancel],
    ["pointercancel", cancel],
    ["scroll", cancel],
    ["contextmenu", nativeMenu],
    ["touchend", touchEnd],
    ["click", click],
  ] as const;
  for (const [type, listener] of listeners) {
    // Browsers default document touch listeners to passive, which could not cancel the lift.
    root.addEventListener(type, listener, { capture: true, passive: false });
  }
  return () => {
    cancel();
    for (const [type, listener] of listeners) root.removeEventListener(type, listener, true);
  };
}
