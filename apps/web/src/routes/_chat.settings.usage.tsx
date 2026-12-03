import { createFileRoute } from "@tanstack/react-router";

import { PlanUsageSettings } from "../components/settings/PlanUsageSettings";

export const Route = createFileRoute("/_chat/settings/usage")({ component: PlanUsageSettings });
