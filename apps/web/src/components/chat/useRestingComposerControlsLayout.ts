import { measureRestingComposerControls } from "./restingComposerControlsMeasurement";
import { observeResize } from "~/lib/observeResize";
import {
  resolveRestingComposerControlsLayout,
  resolveRestingComposerControlsNaturalWidth,
} from "../composerFooterLayout";
import { useLayoutEffect, useRef, useState } from "react";

const FOOTER_EXTRAS_SLACK_PX = 1;

/**
 * `extras` (optional buttons beside the footer's primary actions) give up their space before any
 * control collapses, unless marked `data-footer-extras-pinned`. Hidden extras stay measurable, so
 * showing them again cannot flap.
 */
export function useRestingComposerControlsLayout(
  host: HTMLDivElement | null,
  useControlsAsHost = false,
  extrasElement: HTMLElement | null = null,
) {
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const attachControls = (element: HTMLDivElement | null) => {
    controlsRef.current = element;
    setControls(element);
  };
  const [layout, setLayout] = useState<{
    hiddenCount: number;
    iconOnlyCount?: number;
    visible: boolean;
    extrasVisible: boolean;
  }>({ hiddenCount: 0, visible: true, extrasVisible: true });

  const measure = () => {
    const currentHost = useControlsAsHost ? controls : host;
    if (currentHost === null || !controls) return;

    const measurement = measureRestingComposerControls(controls);
    const style = getComputedStyle(currentHost);
    const hostWidth =
      currentHost.clientWidth -
      (Number.parseFloat(style.paddingInlineStart) || 0) -
      (Number.parseFloat(style.paddingInlineEnd) || 0);
    // Hidden extras leave the flow, so the controls' width plus the extras' (when shown) is the
    // same either way.
    const extrasParent = extrasElement?.parentElement;
    const extrasWidth =
      extrasElement && extrasParent
        ? extrasElement.getBoundingClientRect().width +
          (Number.parseFloat(getComputedStyle(extrasParent).columnGap) || 0)
        : 0;
    const extrasShown = extrasElement?.dataset.footerExtrasHidden !== "true";
    const available = hostWidth + (extrasElement && extrasShown ? extrasWidth : 0);

    setLayout((current) => {
      const extrasVisible =
        extrasElement === null ||
        extrasElement.dataset.footerExtrasPinned === "true" ||
        resolveRestingComposerControlsNaturalWidth(measurement) + extrasWidth <=
          available - (current.extrasVisible ? 0 : FOOTER_EXTRAS_SLACK_PX);
      const next = {
        ...resolveRestingComposerControlsLayout({
          ...measurement,
          hostWidth: available - (extrasElement && extrasVisible ? extrasWidth : 0),
          previous: current,
        }),
        extrasVisible,
      };
      return next.hiddenCount === current.hiddenCount &&
        next.iconOnlyCount === current.iconOnlyCount &&
        next.visible === current.visible &&
        next.extrasVisible === current.extrasVisible
        ? current
        : next;
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes control resize, DOM mutations and font loading to measure which controls fit
  useLayoutEffect(() => {
    const currentHost = useControlsAsHost ? controls : host;
    if (!currentHost || !controls) return;
    let stopObserving = () => {};
    const observeControls = () => {
      stopObserving();
      stopObserving = observeResize(
        [
          currentHost,
          controls,
          ...(extrasElement ? [extrasElement] : []),
          ...controls.querySelectorAll<HTMLElement>(
            "[data-resting-block], [data-composer-control-label], [data-chat-provider-model-picker-label]",
          ),
        ],
        measure,
      );
      measure();
    };
    observeControls();
    const mutations = new MutationObserver(observeControls);
    mutations.observe(controls, { childList: true, subtree: true, characterData: true });
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      stopObserving();
      mutations.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [host, controls, useControlsAsHost, extrasElement, measure]);

  return {
    controlsRef,
    attachControls,
    hiddenBlockCount: layout.hiddenCount,
    iconOnlyBlockCount: layout.iconOnlyCount ?? 0,
    controlsVisible: layout.visible,
    extrasVisible: layout.extrasVisible,
  };
}
