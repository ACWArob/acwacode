import {
  footerExtrasFitOnRow,
  measureRestingComposerControls,
} from "./restingComposerControlsMeasurement";
import { observeResize } from "~/lib/observeResize";
import { resolveRestingComposerControlsLayout } from "../composerFooterLayout";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * `extras` (optional buttons beside the footer's primary actions) leave the controls' row before
 * any control collapses. The caller places them elsewhere and marks the element
 * `data-footer-extras-placement` other than `row`; that placement must keep their width.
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
    extrasFit: boolean;
  }>({ hiddenCount: 0, visible: true, extrasFit: true });

  const measure = () => {
    const currentHost = useControlsAsHost ? controls : host;
    if (currentHost === null || !controls) return;

    const measurement = measureRestingComposerControls(controls);
    const style = getComputedStyle(currentHost);
    const hostWidth =
      currentHost.clientWidth -
      (Number.parseFloat(style.paddingInlineStart) || 0) -
      (Number.parseFloat(style.paddingInlineEnd) || 0);
    const extrasParent = extrasElement?.parentElement;
    const extrasWidth =
      extrasElement && extrasParent
        ? extrasElement.getBoundingClientRect().width +
          (Number.parseFloat(getComputedStyle(extrasParent).columnGap) || 0)
        : 0;
    const extrasOnRow = extrasElement?.dataset.footerExtrasPlacement === "row";
    const rowWidth = hostWidth + (extrasOnRow ? extrasWidth : 0);

    setLayout((current) => {
      const extrasFit =
        extrasElement === null ||
        footerExtrasFitOnRow({ measurement, extrasWidth, rowWidth, onRow: current.extrasFit });
      const next = {
        ...resolveRestingComposerControlsLayout({
          ...measurement,
          hostWidth: rowWidth - (extrasElement && extrasFit ? extrasWidth : 0),
          previous: current,
        }),
        extrasFit,
      };
      return next.hiddenCount === current.hiddenCount &&
        next.iconOnlyCount === current.iconOnlyCount &&
        next.visible === current.visible &&
        next.extrasFit === current.extrasFit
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
    extrasFit: layout.extrasFit,
  };
}
