export type PhoneTab = "chats" | "projects" | "tasks" | "settings";

const under = (pathname: string, section: string) =>
  pathname === section || pathname.startsWith(`${section}/`);

/** The bottom bar's current tab. Everything outside settings is part of chatting. */
export function resolvePhoneTab(pathname: string): PhoneTab {
  if (under(pathname, "/settings/projects")) return "projects";
  if (under(pathname, "/settings/scheduled-tasks")) return "tasks";
  return under(pathname, "/settings") ? "settings" : "chats";
}
