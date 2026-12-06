/** A two-finger tap brings the full-screen toolbar back; longer or moving touches are gestures. */
const TWO_FINGER_TAP_MAX_MS = 350;
const TWO_FINGER_TAP_MAX_MOVE_PX = 12;

export interface TwoFingerTouch {
  /** When the second finger landed. */
  readonly startedAt: number;
  /** The farthest any finger has moved since then. */
  readonly moved: number;
  /** True once a third finger joined, which no longer reads as a tap. */
  readonly crowded: boolean;
}

export function isTwoFingerTap(touch: TwoFingerTouch, endedAt: number): boolean {
  return (
    !touch.crowded &&
    touch.moved <= TWO_FINGER_TAP_MAX_MOVE_PX &&
    endedAt - touch.startedAt <= TWO_FINGER_TAP_MAX_MS
  );
}
