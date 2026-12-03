import { useMediaQuery } from "./useMediaQuery";

export type DeviceLayout = "phone" | "tablet" | "desktop";

const PHONE_MAX_WIDTH = 699;
const TABLET_MAX_WIDTH = 1200;
/** A phone held sideways is wide, but its screen's short side stays under this. */
const PHONE_MAX_SHORT_SIDE = 500;

/**
 * Only touch devices leave the desktop layout, so a narrowed Mac window behaves as it always has.
 */
export function resolveDeviceLayout(input: {
  readonly touch: boolean;
  readonly phoneWidth: boolean;
  readonly tabletWidth: boolean;
  readonly screenShortSide: number;
}): DeviceLayout {
  if (!input.touch) return "desktop";
  if (input.phoneWidth || input.screenShortSide < PHONE_MAX_SHORT_SIDE) return "phone";
  return input.tabletWidth ? "tablet" : "desktop";
}

export function useDeviceLayout(): DeviceLayout {
  const touch = useMediaQuery({ pointer: "coarse" });
  const phoneWidth = useMediaQuery(`(max-width: ${PHONE_MAX_WIDTH}px)`);
  const tabletWidth = useMediaQuery(`(max-width: ${TABLET_MAX_WIDTH}px)`);
  const screenShortSide =
    typeof window === "undefined"
      ? Number.POSITIVE_INFINITY
      : Math.min(window.screen.width, window.screen.height);
  return resolveDeviceLayout({ touch, phoneWidth, tabletWidth, screenShortSide });
}
