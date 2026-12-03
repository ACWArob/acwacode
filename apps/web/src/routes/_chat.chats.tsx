import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useState } from "react";

import ThreadSidebar from "../cabinet/sidebar/CabinetSidebar";
import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { useDeviceLayout } from "../hooks/useDeviceLayout";

/** The phone layout's chat list as a page, so the back gesture returns from it and to it. */
function ChatsRouteView() {
  const phone = useDeviceLayout() === "phone";
  const [reveal] = useState<SidebarRouteReveal>(() => ({ observedKey: null, pendingKey: null }));
  // Wider layouts already show this list beside the chat.
  if (!phone) return <Navigate to="/" replace />;
  return (
    <main
      aria-label="Chats"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar pr-safe pl-safe text-sidebar-foreground"
    >
      <ThreadSidebar routeReveal={reveal} />
    </main>
  );
}

export const Route = createFileRoute("/_chat/chats")({
  component: ChatsRouteView,
});
