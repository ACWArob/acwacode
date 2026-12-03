import { createFileRoute } from "@tanstack/react-router";
import { UpdatesPage } from "../components/updates/UpdatesPage";

export const Route = createFileRoute("/_chat/updates")({
  validateSearch: (search: Record<string, unknown>): { focus?: boolean } =>
    search.focus === true ? { focus: true } : {},
  component: UpdatesPage,
});
