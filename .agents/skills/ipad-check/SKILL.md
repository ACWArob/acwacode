---
name: ipad-check
description: Checklist for verifying tablet and phone layout of the web app, including the Home Screen (standalone PWA) mode on iPad and iPhone. Use after any UI change that touches layout, the app shell, inputs, or the composer.
---

# iPad and phone check

The web app is used daily from the iPad Home Screen icon (standalone PWA), often without a
hardware keyboard. Desktop Chromium hides most of the bugs below, so walk this list.

## Safe areas

- `index.html` keeps `viewport-fit=cover`. Standalone iOS can draw the page under the status bar.
- `#root` pads `env(safe-area-inset-top)`. Full-height shells inside it use
  `h-[calc(100dvh-env(safe-area-inset-top))]`, not `h-dvh`, or the bottom gets clipped.
- `html` and `body` are `height: 100%; overflow: hidden`. Never make the document taller than the
  viewport: iOS can restore or leave it scrolled, hiding the top bar under the status bar.
- Fixed and full-screen layers (`fixed inset-0`, sheets, dialogs) pad their own safe areas
  (`pt-safe`, `pb-safe`, `pl-safe`, `pr-safe` utilities).
- Landscape: left and right insets matter on iPhone; use `--workspace-gutter-start/end`.

## Soft keyboard

- iOS opens the on-screen keyboard only when `focus()` runs inside the tap's own handler. A focus
  in `requestAnimationFrame`, `setTimeout`, an effect, or after `await` focuses silently with no
  keyboard. If the field is hidden until state changes, reveal it with `flushSync` and then focus
  synchronously (see `expandMobileComposer` in `ChatComposer.tsx`).
- `onPointerDown={e => e.preventDefault()}` is fine on buttons (it keeps focus), never on the
  editable element itself.
- No `readOnly`, `inputmode="none"`, or `virtualkeyboardpolicy="manual"` on fields people type in.
- Inputs use at least 16px font on touch (`--font-size-prompt-touch`) or iOS zooms on focus.
- With the keyboard open the composer stays visible: the app shell shrinks to
  `visualViewport.height` (`useKeyboardViewportHeight`), and sheets fit with `data-keyboard-fit`.

## Surfaces with text input

Chat composer (collapsed phone composer too), Cabinet notes, settings fields, command palette,
dialogs with inputs, terminal. Each must open the keyboard on a single tap and stay above it.

## Emulating in Chromium (headless Playwright, never the user's Chrome)

1. Start an isolated dev server (`test-t3-app` skill) and open it in Playwright.
2. iPad: `browser.newContext({ ...devices["iPad Pro 11"], hasTouch: true, isMobile: true })`;
   also check landscape (`devices["iPad Pro 11 landscape"]`) and `devices["iPhone 15"]`.
3. Chromium has no safe-area insets. Fake them by overriding the CSS in the page:
   `document.documentElement.style.setProperty` won't work for `env()`, so inject a style that
   sets `#root { padding-top: 24px }` and check nothing overlaps or clips at the bottom.
4. Check the document never scrolls: `document.scrollingElement.scrollHeight === innerHeight`.
5. Keyboard rule: in `page.evaluate`, call `el.click()` on the trigger and read
   `document.activeElement` on the very next line. It must already be the editable element;
   a later focus means iOS shows no keyboard.
6. Take portrait and landscape screenshots as proof for visual changes.

Chromium cannot prove the real keyboard or status bar. When it matters, ask the user to check on
the device from the Home Screen icon.
