import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_STUDY_FOCUS_PREFS,
  reduceStudyFocusPrefs,
  shouldOfferStudyFocusTip,
  StudyFocusPrefs,
} from "./studyFocusMode.logic";

const StoredPrefs = Schema.fromJsonString(StudyFocusPrefs);
const decode = Schema.decodeUnknownOption(StoredPrefs);
const encode = Schema.encodeSync(StoredPrefs);

describe("reduceStudyFocusPrefs", () => {
  it("toggles, sets, and records the tip without touching the other field", () => {
    const on = reduceStudyFocusPrefs(DEFAULT_STUDY_FOCUS_PREFS, { type: "toggle" });
    expect(on).toEqual({ enabled: true, tipShown: false });
    expect(reduceStudyFocusPrefs(on, { type: "toggle" })).toEqual(DEFAULT_STUDY_FOCUS_PREFS);
    expect(reduceStudyFocusPrefs(on, { type: "set", enabled: true })).toBe(on);
    expect(reduceStudyFocusPrefs(on, { type: "set", enabled: false })).toEqual({
      enabled: false,
      tipShown: false,
    });
    const tipped = reduceStudyFocusPrefs(on, { type: "tip-shown" });
    expect(tipped).toEqual({ enabled: true, tipShown: true });
    expect(reduceStudyFocusPrefs(tipped, { type: "tip-shown" })).toBe(tipped);
  });
});

describe("stored prefs", () => {
  it("round-trips and rejects malformed values, which then fall back to the defaults", () => {
    const encoded = encode({
      enabled: true,
      tipShown: true,
    });
    expect(decode(encoded)).toEqual(Option.some({ enabled: true, tipShown: true }));
    for (const raw of [
      "not json",
      "true",
      '{"enabled":"yes","tipShown":false}',
      '{"enabled":true}',
    ]) {
      expect(Option.isNone(decode(raw))).toBe(true);
    }
  });
});

describe("shouldOfferStudyFocusTip", () => {
  it.each([
    [DEFAULT_STUDY_FOCUS_PREFS, 1180, true],
    [DEFAULT_STUDY_FOCUS_PREFS, 1299, true],
    [DEFAULT_STUDY_FOCUS_PREFS, 1300, false],
    [DEFAULT_STUDY_FOCUS_PREFS, 639, false],
    [{ enabled: false, tipShown: true }, 1180, false],
    [{ enabled: true, tipShown: false }, 1180, false],
  ])("%o at %ipx → %s", (prefs, width, expected) => {
    expect(shouldOfferStudyFocusTip(prefs, width)).toBe(expected);
  });
});
