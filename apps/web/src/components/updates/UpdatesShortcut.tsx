import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { threadShortcutContext } from "../Sidebar.logic";

export function UpdatesShortcut() {
  const navigate = useNavigate();
  const router = useRouter();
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
      const focus = command === "updates.focus" && router.state.location.pathname === "/updates";
      if (command !== "view.openUpdates" && !focus) return;
      event.preventDefault();
      void navigate({ to: "/updates", search: focus ? { focus: true } : {} });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, navigate, router]);
  return null;
}
