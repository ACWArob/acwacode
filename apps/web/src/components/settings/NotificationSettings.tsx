import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useEffect, useState } from "react";

import { useEnvironments } from "../../state/environments";

import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { disablePush, enablePush, isPushEnabled, isPushSupported } from "../../webPush";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Input } from "../ui/input";
import { useSettingsScope } from "./SettingsScopeContext";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { APP_BASE_NAME } from "~/branding";

export function NotificationSettings() {
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        `System banners when a thread fails or needs input or approval, even while ${APP_BASE_NAME} is in front. Applies to this device while ${APP_BASE_NAME} is open.`
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            setPermissionMessage(null);
            if (hasNotificationSound(value)) unlockNotificationAudio();
            if (hasDesktopNotifications(value)) {
              if (typeof Notification === "undefined" || !window.isSecureContext) {
                setPermissionMessage(
                  "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
                );
                return;
              }
              setRequesting(true);
              const permission = await settlePromise(() => Notification.requestPermission());
              setRequesting(false);
              if (permission._tag === "Failure") {
                setPermissionMessage(
                  "Notifications are unavailable in this browser. Sound only is still available.",
                );
                return;
              }
              if (permission.value !== "granted") {
                setPermissionMessage(
                  "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
                );
                return;
              }
            }
            updateSettings({ notificationMode: value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label="Thread notifications">
            <SelectValue>{NOTIFICATION_MODE_LABELS[mode]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function PushNotificationSettings() {
  const { environments } = useEnvironments();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const supported = isPushSupported();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the browser's own subscription.
  useEffect(() => {
    if (supported) void isPushEnabled().then(setEnabled, () => setEnabled(false));
  }, [supported]);

  const change = async (next: boolean) => {
    setBusy(true);
    setProblem(null);
    const result = await settlePromise(() =>
      next ? enablePush(environments.map((item) => item.environmentId)) : disablePush(),
    );
    if (result._tag === "Failure") {
      setProblem(
        next
          ? "Couldn’t turn push on. Allow notifications for this site and try again."
          : "Couldn’t turn push off. Try again.",
      );
    }
    const now = await settlePromise(isPushEnabled);
    if (now._tag === "Success") setEnabled(now.value);
    setBusy(false);
  };

  // The desktop app has no push service; its own banners cover it while it runs.
  if (window.desktopBridge) return null;
  return (
    <SettingsRow
      {...searchableSetting("push-notifications")}
      description={
        problem ??
        (supported
          ? `Tell this device when a thread fails or needs input or approval, even with ${APP_BASE_NAME} closed.`
          : "Needs HTTPS. On iPhone and iPad, add this site to the Home Screen and open it from there.")
      }
      control={
        <Switch
          checked={enabled}
          disabled={!supported || busy}
          onCheckedChange={(checked) => void change(checked)}
          aria-label="Push notifications"
        />
      }
    />
  );
}

export function TelegramNotificationSettings() {
  const { environment } = useSettingsScope();
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const status = environment?.serverConfig?.telegramStatus;
  if (status === undefined) return null;
  const description =
    status === "paired"
      ? settings.telegramNotifications
        ? "Connected"
        : "Paused"
      : status === "unpaired"
        ? "Waiting for the bot’s start command"
        : "Set up the bot in the server’s service.env";
  return (
    <>
      <SettingsRow
        title="Telegram notifications"
        description={description}
        serverScoped
        settingKeys={["telegramNotifications"]}
        control={
          <Switch
            aria-label="Telegram notifications"
            checked={settings.telegramNotifications && status !== "off"}
            disabled={status === "off"}
            onCheckedChange={(telegramNotifications) => update({ telegramNotifications })}
          />
        }
      />
      {status !== "off" && (
        <>
          <SettingsRow
            title="Telegram run results"
            description="Send a Telegram alert when a run finishes or fails."
            serverScoped
            settingKeys={["telegramNotifyWhenDone"]}
            control={
              <Switch
                aria-label="Telegram run results"
                checked={settings.telegramNotifyWhenDone}
                onCheckedChange={(telegramNotifyWhenDone) => update({ telegramNotifyWhenDone })}
              />
            }
          />
          <SettingsRow
            title="Telegram quiet hours"
            description="America/Denver time. Alerts wait for a digest until quiet hours end."
            serverScoped
            settingKeys={["telegramQuietStart", "telegramQuietEnd"]}
            control={
              <div className="flex gap-2">
                <Input
                  type="time"
                  aria-label="Quiet hours start"
                  value={settings.telegramQuietStart}
                  onChange={(event) => {
                    if (event.currentTarget.value)
                      update({ telegramQuietStart: event.currentTarget.value });
                  }}
                />
                <Input
                  type="time"
                  aria-label="Quiet hours end"
                  value={settings.telegramQuietEnd}
                  onChange={(event) => {
                    if (event.currentTarget.value)
                      update({ telegramQuietEnd: event.currentTarget.value });
                  }}
                />
              </div>
            }
          />
          <SettingsRow
            title="Telegram alerts per hour"
            serverScoped
            settingKeys={["telegramHourlyLimit"]}
            control={
              <Select
                value={String(settings.telegramHourlyLimit)}
                onValueChange={(value) => {
                  if (value) update({ telegramHourlyLimit: Number(value) });
                }}
              >
                <SelectTrigger size="sm" aria-label="Telegram alerts per hour">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {[1, 2, 3, 4, 5, 6].map((limit) => (
                    <SelectItem key={limit} value={String(limit)}>
                      {limit}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        </>
      )}
    </>
  );
}
