import { describe, expect, it } from "vite-plus/test";

import {
  canvasRatio,
  fingersOf,
  isDoubleTap,
  isTap,
  NOTE_ZOOM_MAX,
  pinchMayStart,
  pinchView,
  wheelZoom,
  zoomView,
} from "./noteZoom.logic";

const view = { zoom: 1, left: 0, top: 100 };

describe("note sheet zoom", () => {
  it("keeps the page point under the focus while zooming", () => {
    expect(zoomView(view, 2, { x: 50, y: 200 })).toEqual({ zoom: 2, left: 50, top: 400 });
    expect(zoomView({ zoom: 2, left: 50, top: 400 }, 1, { x: 50, y: 200 })).toEqual(view);
    expect(zoomView(view, 99, { x: 0, y: 0 }).zoom).toBe(NOTE_ZOOM_MAX);
    // Fitted again, nothing is left to the side.
    expect(zoomView({ zoom: 2, left: 0, top: 0 }, 0.2, { x: 300, y: 300 })).toEqual({
      zoom: 1,
      left: 0,
      top: 0,
    });
  });

  it("zooms with the fingers' spread and pans with their middle", () => {
    const start = fingersOf({ x: 100, y: 200 }, { x: 200, y: 200 });
    const spread = fingersOf({ x: 44, y: 180 }, { x: 256, y: 180 });
    expect(pinchView(view, start, spread)).toEqual({ zoom: 2, left: 150, top: 420 });
    const dragged = fingersOf({ x: 100, y: 150 }, { x: 208, y: 150 });
    expect(pinchView(view, start, dragged)).toEqual({ zoom: 1, left: 0, top: 150 });
  });

  it("turns a trackpad pinch into zoom within its limits", () => {
    expect(wheelZoom(1, -10)).toBeGreaterThan(1);
    expect(wheelZoom(2, 10)).toBeLessThan(2);
    expect(wheelZoom(1, 10)).toBe(1);
  });

  it("draws at screen resolution until the canvas would be too large", () => {
    expect(canvasRatio(700, 900, 2)).toBe(2);
    const ratio = canvasRatio(2100, 2718, 2);
    expect(ratio).toBeLessThan(2);
    expect(2100 * 2718 * ratio * ratio).toBeCloseTo(16_000_000, -1);
  });

  it("does not take the writing hand for a pinch or a tap", () => {
    const fingers = { active: "touch", sinceFirstTouch: 80, sincePen: 5000 };
    expect(pinchMayStart(fingers)).toBe(true);
    expect(pinchMayStart({ ...fingers, active: "pen" })).toBe(false);
    expect(pinchMayStart({ ...fingers, sinceFirstTouch: 900 })).toBe(false);
    expect(pinchMayStart({ ...fingers, sincePen: 200 })).toBe(false);
    const tap = { moved: 3, held: 90, sincePen: 5000 };
    expect(isTap(tap)).toBe(true);
    expect(isTap({ ...tap, held: 700 })).toBe(false);
    expect(isTap({ ...tap, moved: 30 })).toBe(false);
    expect(isTap({ ...tap, sincePen: 200 })).toBe(false);
  });

  it("pairs taps close in time and place", () => {
    const first = { x: 10, y: 10, time: 1000 };
    expect(isDoubleTap(first, { x: 20, y: 15, time: 1200 })).toBe(true);
    expect(isDoubleTap(first, { x: 20, y: 15, time: 1400 })).toBe(false);
    expect(isDoubleTap(first, { x: 200, y: 15, time: 1100 })).toBe(false);
    expect(isDoubleTap(null, first)).toBe(false);
  });
});
