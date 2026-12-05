import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { ExternalLinkIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { useUpdatePrimarySettings } from "~/hooks/useSettings";
import { ensureLocalApi } from "~/localApi";
import { randomUUID } from "~/lib/utils";
import { primaryServerProvidersAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import {
  AGENT_SESSION_LIMIT,
  AGENT_WEEKLY_LIMIT,
  formatResetTime,
  fromDateTimeInput,
  toDateTimeInput,
  windowHasReset,
} from "./PlanUsage.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { usePlanUsage } from "./usePlanUsage";

function WindowRow({
  title,
  window,
  nowMs,
}: {
  readonly title: string;
  readonly window: ServerProviderUsageWindow;
  readonly nowMs: number;
}) {
  const description =
    window.resetsAt === undefined
      ? "Reset time not reported"
      : windowHasReset(window, nowMs)
        ? `Reset ${formatResetTime(window.resetsAt)}, after this reading`
        : `Resets ${formatResetTime(window.resetsAt)}`;
  return (
    <SettingsRow
      title={title}
      description={description}
      control={<span className="text-sm tabular-nums">{Math.floor(window.usedPercent)}% used</span>}
    />
  );
}

const windowTitle = (window: ServerProviderUsageWindow) =>
  window.kind === "session" ? "5-hour window" : window.label;

export function PlanUsageSettings() {
  const {
    environmentId,
    codex,
    error,
    isPending,
    refresh,
    spareResets,
    nowMs,
    agentsOk,
    expiring,
  } = usePlanUsage();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const updateSettings = useUpdatePrimarySettings();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const claude = providers.filter(
    (provider) => provider.driver === "claudeAgent" && provider.usageLimits?.windows.length,
  );
  if (environmentId === null) {
    return (
      <p className="p-8 text-sm text-muted-foreground">Connect an environment to see plan usage.</p>
    );
  }

  return (
    <SettingsPageContainer>
      <SettingsSection
        {...searchableSetting("plan-usage")}
        title="Codex"
        headerAction={
          <Button variant="ghost-muted" size="sm" disabled={isPending} onClick={refresh}>
            Refresh
          </Button>
        }
      >
        {codex ? (
          <>
            {codex.windows.map((window) => (
              <WindowRow
                key={window.id}
                title={windowTitle(window)}
                window={window}
                nowMs={nowMs}
              />
            ))}
            <SettingsRow
              title="Agents"
              description={`Agents may use Codex while the 5-hour window is under ${AGENT_SESSION_LIMIT}% and the weekly under ${AGENT_WEEKLY_LIMIT}%. Read from the last Codex run, ${formatResetTime(codex.checkedAt)}.`}
              control={
                <Badge variant={agentsOk ? "success" : "error"}>{agentsOk ? "OK" : "STOP"}</Badge>
              }
            />
          </>
        ) : (
          <SettingsRow
            title={isPending ? "Reading Codex usage…" : "No Codex usage found"}
            description={error ?? "It appears after Codex has run once on this machine."}
          />
        )}
      </SettingsSection>
      <SettingsSection title="Claude">
        {claude.length === 0 ? (
          <SettingsRow
            title="No Claude usage reported"
            description="It appears once the Claude provider reports your subscription limits."
          />
        ) : (
          claude.flatMap((provider) =>
            (provider.usageLimits?.windows ?? []).map((window) => (
              <WindowRow
                key={`${provider.instanceId}:${window.id}`}
                title={
                  claude.length > 1
                    ? `${provider.displayName ?? provider.instanceId}: ${windowTitle(window)}`
                    : windowTitle(window)
                }
                window={window}
                nowMs={nowMs}
              />
            )),
          )
        )}
      </SettingsSection>
      <SettingsSection
        {...searchableSetting("spare-resets")}
        headerAction={
          <Button
            variant="ghost-muted"
            size="sm"
            disabled={!canWrite}
            onClick={() =>
              updateSettings({ editSpareReset: { id: randomUUID(), label: "Full reset" } })
            }
          >
            <PlusIcon className="size-3.5" aria-hidden="true" />
            Add reset
          </Button>
        }
      >
        {spareResets.map((reset) => (
          <SettingsRow
            key={reset.id}
            title={
              <DraftInput
                size="sm"
                value={reset.label}
                disabled={!canWrite}
                aria-label="Reset name"
                onCommit={(label) =>
                  updateSettings({ editSpareReset: { id: reset.id, label: label.trim() } })
                }
              />
            }
            description={
              reset.expiresAt === undefined
                ? "No expiry set"
                : Date.parse(reset.expiresAt) <= nowMs
                  ? `Expired ${formatResetTime(reset.expiresAt)}`
                  : `Expires ${formatResetTime(reset.expiresAt)}`
            }
            control={
              <div className="flex items-center gap-2">
                <DraftInput
                  size="sm"
                  type="datetime-local"
                  value={toDateTimeInput(reset.expiresAt)}
                  disabled={!canWrite}
                  aria-label="Reset expiry"
                  onCommit={(value) =>
                    updateSettings({
                      editSpareReset: { id: reset.id, expiresAt: fromDateTimeInput(value) },
                    })
                  }
                />
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  disabled={!canWrite}
                  aria-label="Remove reset"
                  onClick={() => updateSettings({ removeSpareReset: reset.id })}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            }
          />
        ))}
        <SettingsRow
          title="Use a reset"
          description="Opens ChatGPT settings, where you press the reset yourself. Remove it from this list afterwards."
          status={
            expiring ? (
              <Badge variant="warning">
                A reset expires in {expiring.hoursLeft}h and the weekly window is nearly used up
              </Badge>
            ) : undefined
          }
          control={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(CHATGPT_USAGE_URL)}
            >
              Use reset
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </Button>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
