import { createFileRoute, Navigate } from "@tanstack/react-router";

import { SettingsSidebarNav } from "../components/settings/SettingsSidebarNav";
import { useDeviceLayout } from "../hooks/useDeviceLayout";

/** The phone layout's list of settings sections; wider layouts keep it beside each section. */
function SettingsSectionsRouteView() {
  const phone = useDeviceLayout() === "phone";
  if (!phone) return <Navigate to="/settings/general" replace />;
  return <SettingsSidebarNav pathname="/settings/sections" page />;
}

export const Route = createFileRoute("/_chat/settings/sections")({
  component: SettingsSectionsRouteView,
});
