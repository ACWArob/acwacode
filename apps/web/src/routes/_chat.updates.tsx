import { createFileRoute } from "@tanstack/react-router";
import { UpdatesPage } from "../components/updates/UpdatesPage";

export const Route = createFileRoute("/_chat/updates")({
  component: UpdatesPage,
});
