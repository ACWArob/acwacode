import { useNowMinute } from "~/hooks/useNowMinute";
import { usePrimarySettings } from "~/hooks/useSettings";
import { usePrimaryEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { agentsMayUseCodex, expiringSpareReset } from "./PlanUsage.logic";

/** Plan usage for the machine this app runs on. */
export function usePlanUsage() {
  const environmentId = usePrimaryEnvironment()?.environmentId ?? null;
  const query = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.codexPlanUsage({ environmentId, input: {} }),
  );
  const spareResets = usePrimarySettings((settings) => settings.spareResets);
  const nowMs = Date.parse(`${useNowMinute()}Z`);
  return {
    environmentId,
    codex: query.data,
    error: query.error,
    isPending: query.isPending,
    refresh: query.refresh,
    spareResets,
    nowMs,
    agentsOk: agentsMayUseCodex(query.data),
    expiring: expiringSpareReset(spareResets, query.data, nowMs),
  };
}
