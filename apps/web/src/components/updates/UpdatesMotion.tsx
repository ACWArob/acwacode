import type { ReactNode } from "react";
import { flushSync } from "react-dom";

/**
 * Slides elements out and closes the space they held, then runs `then` while they are still
 * hidden. With reduced motion it runs at once.
 */
export function slideAway(nodes: readonly HTMLElement[], then: () => void) {
  const leaving = nodes.filter((node) => !node.dataset.leaving);
  if (nodes.length > 0 && leaving.length === 0) return;
  if (leaving.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    then();
    return;
  }
  const animations = leaving.map((node) => {
    const height = `${node.offsetHeight}px`;
    node.dataset.leaving = "true";
    node.style.overflow = "hidden";
    // Eased per keyframe: easing the whole animation would rush the slide into the first frames.
    return node.animate(
      [
        { height, opacity: 1, transform: "translateX(0)", easing: "ease-in" },
        { height, opacity: 0, transform: "translateX(3rem)", offset: 0.55, easing: "ease-out" },
        { height: "0px", opacity: 0, transform: "translateX(3rem)", marginBlock: "0px" },
      ],
      { duration: 200, fill: "forwards" },
    );
  });
  const restore = () => {
    for (const animation of animations) animation.cancel();
    for (const node of leaving) {
      delete node.dataset.leaving;
      node.style.overflow = "";
    }
  };
  void Promise.all(animations.map((animation) => animation.finished)).then(() => {
    flushSync(then);
    // Anything that stayed, because newer activity arrived meanwhile, shows again.
    restore();
  }, restore);
}

/** The row, or the whole group or section when the row is the last thing in it. */
export function leaveTarget(row: HTMLElement) {
  let target = row;
  for (const selector of ["[data-update-group]", "[data-update-section]"]) {
    const wrapper = row.closest<HTMLElement>(selector);
    if (wrapper?.querySelectorAll("[data-update-row]").length === 1) target = wrapper;
  }
  return target;
}

/** A small dip while the button inside is held. */
export function Pressable({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex motion-safe:transition-transform motion-safe:duration-150 motion-safe:active:scale-95">
      {children}
    </span>
  );
}
