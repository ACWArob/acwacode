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

const PHONE_WIDTH_QUERY = `(max-width: ${PHONE_MAX_WIDTH}px)`;
const TABLET_WIDTH_QUERY = `(max-width: ${TABLET_MAX_WIDTH}px)`;

const screenShortSide = () =>
  typeof window === "undefined"
    ? Number.POSITIVE_INFINITY
    : Math.min(window.screen.width, window.screen.height);

/** For event handlers; components use `useDeviceLayout`. */
export function readDeviceLayout(): DeviceLayout {
  return resolveDeviceLayout({
    touch: window.matchMedia("(pointer: coarse)").matches,
    phoneWidth: window.matchMedia(PHONE_WIDTH_QUERY).matches,
    tabletWidth: window.matchMedia(TABLET_WIDTH_QUERY).matches,
    screenShortSide: screenShortSide(),
  });
}

export function useDeviceLayout(): DeviceLayout {
  const touch = useMediaQuery({ pointer: "coarse" });
  const phoneWidth = useMediaQuery(PHONE_WIDTH_QUERY);
  const tabletWidth = useMediaQuery(TABLET_WIDTH_QUERY);
  return resolveDeviceLayout({
    touch,
    phoneWidth,
    tabletWidth,
    screenShortSide: screenShortSide(),
  });
}
