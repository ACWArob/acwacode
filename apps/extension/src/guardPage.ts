/**
 * Runs in the page's own world while an agent drives a tab: scripts there can start a download
 * without any click, or freeze the tab behind a dialog. Chrome serializes it, so it stands alone.
 */
export function guardPage(on: boolean): void {
  const scope = window as { kotraiRestore?: () => void };
  if (!on) {
    scope.kotraiRestore?.();
    delete scope.kotraiRestore;
    return;
  }
  if (scope.kotraiRestore) return;
  const { alert, confirm, prompt, open } = window;
  const click = HTMLAnchorElement.prototype.click;
  const refuseDownload = (event: Event) => {
    const link = event
      .composedPath()
      .find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    if (link?.hasAttribute("download")) event.preventDefault();
  };
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.hasAttribute("download")) click.call(this);
  };
  addEventListener("click", refuseDownload, true);
  // Confirming is the user's call.
  window.alert = () => {};
  window.confirm = () => false;
  window.prompt = () => null;
  // Chrome blocks a popup a script asked for, so go there in this tab.
  window.open = (url) => {
    if (url) location.assign(url);
    return null;
  };
  scope.kotraiRestore = () => {
    HTMLAnchorElement.prototype.click = click;
    removeEventListener("click", refuseDownload, true);
    Object.assign(window, { alert, confirm, prompt, open });
  };
}
