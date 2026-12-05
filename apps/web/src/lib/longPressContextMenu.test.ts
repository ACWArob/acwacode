import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { startLongPressContextMenu } from "./longPressContextMenu";

/** A row: events dispatched on it reach the listeners, as they would after capturing. */
function press() {
  const row = Object.assign(new EventTarget(), { closest: () => ({}) });
  let menus = 0;
  row.addEventListener("menu", () => menus++);
  const stop = startLongPressContextMenu(row, () => new Event("menu"));
  const send = (type: string, x = 0) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerType: "touch",
      clientX: x,
      clientY: 0,
    });
    row.dispatchEvent(event);
    return event;
  };
  return { send, stop, menus: () => menus };
}

describe("long press context menu", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens after a hold and swallows the click that follows", () => {
    const { send, menus, stop } = press();
    send("pointerdown");
    vi.advanceTimersByTime(500);
    expect(menus()).toBe(1);
    send("pointerup");
    expect(send("touchend").defaultPrevented).toBe(true);
    expect(send("click").defaultPrevented).toBe(true);
    expect(send("click").defaultPrevented).toBe(false);
    stop();
  });

  it("stays out of the way of a tap or a scroll", () => {
    const { send, menus, stop } = press();
    send("pointerdown");
    send("pointerup");
    send("pointerdown");
    send("pointermove", 40);
    vi.advanceTimersByTime(1000);
    expect(menus()).toBe(0);
    expect(send("click").defaultPrevented).toBe(false);
    stop();
  });
});
