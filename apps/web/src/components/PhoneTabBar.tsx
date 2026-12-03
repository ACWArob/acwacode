import { Link, useLocation } from "@tanstack/react-router";
import { CalendarClockIcon, FolderIcon, MessageSquareIcon, SettingsIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { useSidebar } from "./ui/sidebar";

export const PHONE_TAB_BAR_HEIGHT = "calc(3.5rem + env(safe-area-inset-bottom))";

const NOT_TYPED_INPUTS = new Set(["button", "checkbox", "color", "file", "radio", "range"]);

const isTyping = () => {
  const element = document.activeElement;
  if (element instanceof HTMLInputElement) return !NOT_TYPED_INPUTS.has(element.type);
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
};

const subscribeFocus = (onChange: () => void) => {
  document.addEventListener("focusin", onChange);
  document.addEventListener("focusout", onChange);
  return () => {
    document.removeEventListener("focusin", onChange);
    document.removeEventListener("focusout", onChange);
  };
};

/** The bar gets out of the way while the on-screen keyboard is up. */
export function usePhoneTabBarHidden(): boolean {
  return useSyncExternalStore(subscribeFocus, isTyping, () => false);
}

const TAB_CLASS =
  "flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-2xs font-medium text-muted-foreground aria-[current=page]:text-foreground";

/** The phone layout's navigation: chats, projects, scheduled tasks, and settings. */
export function PhoneTabBar() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const hidden = usePhoneTabBarHidden();
  const { toggleSidebar } = useSidebar();
  if (hidden) return null;
  const projects = pathname === "/settings/projects";
  const tasks = pathname === "/settings/scheduled-tasks";
  const settings = pathname.startsWith("/settings/") && !projects && !tasks;
  const current = (active: boolean) => (active ? ("page" as const) : undefined);
  return (
    <nav
      aria-label="Main"
      data-phone-tab-bar=""
      className="relative z-[60] flex shrink-0 border-t border-border bg-background pb-safe"
    >
      <button
        type="button"
        className={TAB_CLASS}
        aria-current={current(!projects && !tasks && !settings)}
        onClick={toggleSidebar}
      >
        <MessageSquareIcon className="size-5" />
        Chats
      </button>
      <Link to="/settings/projects" className={TAB_CLASS} aria-current={current(projects)}>
        <FolderIcon className="size-5" />
        Projects
      </Link>
      <Link to="/settings/scheduled-tasks" className={TAB_CLASS} aria-current={current(tasks)}>
        <CalendarClockIcon className="size-5" />
        Tasks
      </Link>
      <Link to="/settings/general" className={TAB_CLASS} aria-current={current(settings)}>
        <SettingsIcon className="size-5" />
        Settings
      </Link>
    </nav>
  );
}
