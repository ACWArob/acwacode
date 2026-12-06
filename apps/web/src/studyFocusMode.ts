import { useSyncExternalStore } from "react";

import { toastManager } from "./components/ui/toast";
import { useShownThreadRouteTarget } from "./hooks/useShownThreadRouteTarget";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";
import { useMediaQuery } from "./hooks/useMediaQuery";
import {
  rightPanelHostRef,
  selectActiveRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";
import {
  DEFAULT_STUDY_FOCUS_PREFS,
  reduceStudyFocusPrefs,
  shouldOfferStudyFocusTip,
  STUDY_FOCUS_MODE_MIN_WIDTH_PX,
  STUDY_FOCUS_MODE_STORAGE_KEY,
  StudyFocusPrefs,
  studyFocusModeAvailable,
  type StudyFocusAction,
} from "./studyFocusMode.logic";

function readStudyFocusPrefs(): StudyFocusPrefs {
  return readLocalStorageValue(
    STUDY_FOCUS_MODE_STORAGE_KEY,
    DEFAULT_STUDY_FOCUS_PREFS,
    StudyFocusPrefs,
  );
}

function dispatch(action: StudyFocusAction): void {
  writeLocalStorageValue(
    STUDY_FOCUS_MODE_STORAGE_KEY,
    (prefs) => reduceStudyFocusPrefs(prefs, action),
    DEFAULT_STUDY_FOCUS_PREFS,
    StudyFocusPrefs,
  );
}

export const toggleStudyFocusMode = () => dispatch({ type: "toggle" });
export const setStudyFocusMode = (enabled: boolean) => dispatch({ type: "set", enabled });

const subscribe = (onChange: () => void) =>
  subscribeLocalStorageKey(STUDY_FOCUS_MODE_STORAGE_KEY, onChange);
const readEnabled = () => readStudyFocusPrefs().enabled;

/** The stored per-device choice, whether or not this screen can show it. */
export function useStudyFocusModeEnabled(): boolean {
  return useSyncExternalStore(subscribe, readEnabled, readEnabled);
}

/**
 * Whether the shown thread's note sheet is maximized on a screen wide enough for focus mode: the
 * sheet is then full screen, with its own slim toolbar and no panel chrome around it.
 */
export function useNoteSheetFullScreen(): boolean {
  const wide = useMediaQuery({ min: STUDY_FOCUS_MODE_MIN_WIDTH_PX });
  const shownTarget = useShownThreadRouteTarget().shownTarget;
  const panelRef = shownTarget?.kind === "server" ? rightPanelHostRef(shownTarget.threadRef) : null;
  const maximizedNotes = useRightPanelStore(
    (state) =>
      selectThreadRightPanelState(state.byThreadKey, panelRef).maximized === true &&
      selectActiveRightPanel(state.byThreadKey, panelRef) === "notes",
  );
  return maximizedNotes && wide;
}

/**
 * Whether the chrome is hidden right now: only on a thread, where the header's exit button is
 * on screen, and never on phones, whose layout has its own chrome. A full-screen note sheet hides
 * it too, until the sheet is restored.
 */
export function useStudyFocusModeActive(): boolean {
  const enabled = useStudyFocusModeEnabled();
  const wide = useMediaQuery({ min: STUDY_FOCUS_MODE_MIN_WIDTH_PX });
  const threadShown = useShownThreadRouteTarget().shownTarget !== null;
  const notesFullScreen = useNoteSheetFullScreen();
  return notesFullScreen || (enabled && wide && threadShown);
}

/** Shows the once-per-device focus mode tip when the notes panel opens on a cramped screen. */
export function offerStudyFocusTip(): void {
  if (!shouldOfferStudyFocusTip(readStudyFocusPrefs(), window.innerWidth)) return;
  // Marked first so a second header on screen does not show it again.
  dispatch({ type: "tip-shown" });
  const id = toastManager.add({
    type: "info",
    title: "Tip: Focus mode gives the sheet more room",
    timeout: 10_000,
    actionProps: {
      children: "Turn on",
      onClick: () => {
        setStudyFocusMode(true);
        toastManager.close(id);
      },
    },
  });
}

/** For spoken and palette commands: a phone-width screen keeps its chrome. */
export function studyFocusModeAvailableHere(): boolean {
  return studyFocusModeAvailable(window.innerWidth);
}
