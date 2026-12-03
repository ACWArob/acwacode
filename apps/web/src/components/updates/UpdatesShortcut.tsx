import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { threadShortcutContext } from "../Sidebar.logic";

export function UpdatesShortcut() {
  const navigate = useNavigate();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The shortcut listens globally across routes.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen()) return;
      if (event.target instanceof Element && event.target.closest("[data-keybinding-capture]"))
        return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: { ...threadShortcutContext(null), editableFocus: isEditableFocused(event.target) },
      });
      if (command !== "view.openUpdates") return;
      event.preventDefault();
      void navigate({ to: "/updates" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, navigate]);
  return null;
}
