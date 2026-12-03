import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import ThreadSidebar from "../cabinet/sidebar/CabinetSidebar";
import { DashboardButton } from "../cabinet/TopBar";
import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { useDeviceLayout } from "../hooks/useDeviceLayout";

/** The phone layout's chat list as a page, so the back gesture returns from it and to it. */
function ChatsRouteView() {
  const phone = useDeviceLayout() === "phone";
  const [reveal] = useState<SidebarRouteReveal>(() => ({ observedKey: null, pendingKey: null }));
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves through browser history when a rotation or split view widens the page
  useEffect(() => {
    if (phone) return;
    // Wider layouts already show this list beside the chat.
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: "/", replace: true });
  }, [phone, router]);
  if (!phone) return null;
  return (
    <main
      aria-label="Chats"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar pr-safe pl-safe text-sidebar-foreground"
    >
      <div className="flex shrink-0 justify-end px-3 pt-2">
        <DashboardButton current={false} />
      </div>
      <ThreadSidebar routeReveal={reveal} />
    </main>
  );
}

export const Route = createFileRoute("/_chat/chats")({
  component: ChatsRouteView,
});
