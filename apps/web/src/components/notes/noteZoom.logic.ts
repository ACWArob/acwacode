/** 1 fits the page to the panel's width. */
export const NOTE_ZOOM_MIN = 1;
export const NOTE_ZOOM_MAX = 3;
/** iOS Safari blanks a canvas of more pixels than this. */
const MAX_CANVAS_PIXELS = 16_000_000;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_REACH_PX = 32;
/** A second finger landing within this of the first can be a pinch. */
const PINCH_JOIN_MS = 300;
/** A touch this soon after the pencil is taken for the writing hand. */
const PEN_REST_MS = 600;
/** A tap is brief and stays put. */
const TAP_HOLD_MS = 250;
const TAP_WANDER_PX = 10;
/** Fingers resting this close to their starting spread pan without zooming. */
const PINCH_SLOP_PX = 12;

const clampZoom = (zoom: number) => Math.max(NOTE_ZOOM_MIN, Math.min(NOTE_ZOOM_MAX, zoom));

/** A zoom and scroll position; `x` and `y` of a focus are measured from the scroller's corner. */
export interface NoteView {
  readonly zoom: number;
  readonly left: number;
  readonly top: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** The view at `zoom` that puts the page point under `from` (in `view`) under `to`. */
export function zoomView(view: NoteView, zoom: number, from: Point, to: Point = from): NoteView {
  const next = clampZoom(zoom);
  const ratio = next / view.zoom;
  return {
    zoom: next,
    left: Math.max(0, (view.left + from.x) * ratio - to.x),
    top: Math.max(0, (view.top + from.y) * ratio - to.y),
  };
}

export interface Fingers {
  readonly mid: Point;
  readonly spread: number;
}

export function fingersOf(a: Point, b: Point): Fingers {
  return {
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    spread: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

/** Where two fingers that started at `start` over `view` have taken the page. */
export function pinchView(view: NoteView, start: Fingers, now: Fingers): NoteView {
  const moved = now.spread - start.spread;
  const spread = start.spread + Math.sign(moved) * Math.max(0, Math.abs(moved) - PINCH_SLOP_PX);
  const zoom = start.spread > 0 ? view.zoom * (spread / start.spread) : view.zoom;
  return zoomView(view, zoom, start.mid, now.mid);
}

/** The zoom after a trackpad pinch, which browsers report as a wheel turned with Control. */
export const wheelZoom = (zoom: number, deltaY: number) =>
  clampZoom(zoom * Math.exp(-Math.max(-50, Math.min(50, deltaY)) * 0.01));

/** Canvas pixels per CSS pixel: the screen's, less where the canvas would be too large. */
export const canvasRatio = (width: number, height: number, devicePixelRatio: number) =>
  Math.min(devicePixelRatio, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)));

export interface Tap extends Point {
  readonly time: number;
}

export const isDoubleTap = (previous: Tap | null, tap: Tap) =>
  previous !== null &&
  tap.time - previous.time <= DOUBLE_TAP_MS &&
  Math.hypot(tap.x - previous.x, tap.y - previous.y) <= DOUBLE_TAP_REACH_PX;

/**
 * Whether a second touch begins a pinch: the two land together, while no pencil or mouse is at
 * work and the pencil has been away long enough that they are not the writing hand settling.
 */
export const pinchMayStart = (input: {
  /** The pointer type of the gesture in progress, or null. */
  readonly active: string | null;
  readonly sinceFirstTouch: number;
  readonly sincePen: number;
}) =>
  (input.active === null || input.active === "touch") &&
  input.sinceFirstTouch < PINCH_JOIN_MS &&
  input.sincePen > PEN_REST_MS;

export const isTap = (input: {
  readonly moved: number;
  readonly held: number;
  readonly sincePen: number;
}) => input.moved <= TAP_WANDER_PX && input.held <= TAP_HOLD_MS && input.sincePen > PEN_REST_MS;
