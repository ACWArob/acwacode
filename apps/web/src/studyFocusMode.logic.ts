import * as Schema from "effect/Schema";

export const STUDY_FOCUS_MODE_STORAGE_KEY = "kotrai:study-focus-mode:v1";

/** Phones (Tailwind `max-sm`) keep their own layout, so focus mode applies from this width up. */
export const STUDY_FOCUS_MODE_MIN_WIDTH_PX = 640;
/** Below this width the notes panel is cramped enough to suggest focus mode once. */
const STUDY_FOCUS_TIP_MAX_WIDTH_PX = 1300;

export const StudyFocusPrefs = Schema.Struct({
  enabled: Schema.Boolean,
  tipShown: Schema.Boolean,
});
export type StudyFocusPrefs = typeof StudyFocusPrefs.Type;

export const DEFAULT_STUDY_FOCUS_PREFS: StudyFocusPrefs = { enabled: false, tipShown: false };

export type StudyFocusAction =
  | { readonly type: "toggle" }
  | { readonly type: "set"; readonly enabled: boolean }
  | { readonly type: "tip-shown" };

export function reduceStudyFocusPrefs(
  prefs: StudyFocusPrefs,
  action: StudyFocusAction,
): StudyFocusPrefs {
  switch (action.type) {
    case "toggle":
      return { ...prefs, enabled: !prefs.enabled };
    case "set":
      return prefs.enabled === action.enabled ? prefs : { ...prefs, enabled: action.enabled };
    case "tip-shown":
      return prefs.tipShown ? prefs : { ...prefs, tipShown: true };
  }
}

export function studyFocusModeAvailable(viewportWidth: number): boolean {
  return viewportWidth >= STUDY_FOCUS_MODE_MIN_WIDTH_PX;
}

/** The one-time tip shows the first time notes open on a cramped, non-phone screen. */
export function shouldOfferStudyFocusTip(prefs: StudyFocusPrefs, viewportWidth: number): boolean {
  return (
    !prefs.enabled &&
    !prefs.tipShown &&
    studyFocusModeAvailable(viewportWidth) &&
    viewportWidth < STUDY_FOCUS_TIP_MAX_WIDTH_PX
  );
}
