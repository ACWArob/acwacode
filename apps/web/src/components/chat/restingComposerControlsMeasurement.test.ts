import { describe, expect, it } from "vite-plus/test";

import { resolveRestingComposerControlsNaturalWidth } from "../composerFooterLayout";
import { footerExtrasFitOnRow } from "./restingComposerControlsMeasurement";

describe("footerExtrasFitOnRow", () => {
  const measurement = {
    gap: 2,
    naturalFixedWidth: 120,
    minimumFixedWidth: 60,
    blockWidths: [90, 80],
    overflowWidth: 28,
  };
  const naturalWidth = resolveRestingComposerControlsNaturalWidth(measurement);
  const extrasWidth = 104 + 8;

  it.each([
    { name: "fits on the row", rowWidth: naturalWidth + extrasWidth + 10, onRow: true, fit: true },
    {
      name: "fits exactly on the row",
      rowWidth: naturalWidth + extrasWidth,
      onRow: true,
      fit: true,
    },
    {
      name: "stacks when short",
      rowWidth: naturalWidth + extrasWidth - 1,
      onRow: true,
      fit: false,
    },
    {
      name: "stays stacked at the exact width",
      rowWidth: naturalWidth + extrasWidth,
      onRow: false,
      fit: false,
    },
    {
      name: "returns to the row past the slack",
      rowWidth: naturalWidth + extrasWidth + 1,
      onRow: false,
      fit: true,
    },
  ])("$name", ({ rowWidth, onRow, fit }) => {
    expect(footerExtrasFitOnRow({ measurement, extrasWidth, rowWidth, onRow })).toBe(fit);
  });
});
