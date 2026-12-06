export type PhoneTab = "chats" | "projects" | "tasks" | "settings";

export const PHONE_PROJECTS_PATH = "/dashboard";

const under = (pathname: string, section: string) =>
  pathname === section || pathname.startsWith(`${section}/`);

/** The bottom bar's current tab. Routes outside the dashboard and settings belong to Chats. */
export function resolvePhoneTab(pathname: string): PhoneTab {
  if (under(pathname, PHONE_PROJECTS_PATH)) return "projects";
  if (under(pathname, "/settings/scheduled-tasks")) return "tasks";
  return under(pathname, "/settings") ? "settings" : "chats";
}
