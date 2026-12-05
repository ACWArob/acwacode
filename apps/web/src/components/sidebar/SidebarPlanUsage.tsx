import { useNavigate } from "@tanstack/react-router";

import type { ServerProviderUsageWindow } from "@t3tools/contracts";

import { codexWindows, windowHasReset } from "../settings/PlanUsage.logic";
import { usePlanUsage } from "../settings/usePlanUsage";
import { Badge } from "../ui/badge";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "../ui/sidebar";

// A window that rolled over since the last Codex run still shows that run's number, marked old.
const percent = (window: ServerProviderUsageWindow, nowMs: number) =>
  `${Math.floor(window.usedPercent)}%${windowHasReset(window, nowMs) ? " (old)" : ""}`;

export function SidebarPlanUsage() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const { codex, agentsOk, expiring, nowMs } = usePlanUsage();
  const { session, weekly } = codexWindows(codex);
  if (!session || !weekly) return null;
  const open = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/settings/usage" });
  };
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="sm" onClick={open}>
          <span className="truncate tabular-nums">
            Codex 5h {percent(session, nowMs)} · week {percent(weekly, nowMs)}
          </span>
          <span className="ms-auto flex shrink-0">
            <Badge size="sm" variant={agentsOk ? "success" : "error"}>
              {agentsOk ? "OK" : "STOP"}
            </Badge>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {expiring ? (
        <SidebarMenuItem>
          <SidebarMenuButton size="sm" onClick={open}>
            <Badge size="sm" variant="warning">
              Spare reset expires in {expiring.hoursLeft}h
            </Badge>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
    </SidebarMenu>
  );
}
