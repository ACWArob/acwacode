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

export function CompletionBannerSettings() {
  const enabled = useScopedSettings((settings) => settings.completionBannersEnabled);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("completion-banners")}
      description="Also show a system banner when a run finishes or hits a usage limit."
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => updateSettings({ completionBannersEnabled: checked })}
          aria-label="Banners for finished runs"
        />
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
