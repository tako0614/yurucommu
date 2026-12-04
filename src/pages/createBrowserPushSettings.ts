import { createSignal } from "solid-js";
import {
  disableBrowserNotificationPush,
  enableBrowserNotificationPush,
  getBrowserNotificationPushState,
  refreshBrowserNotificationPush,
  type BrowserNotificationPushConfig,
  type BrowserNotificationPushState,
} from "../lib/api.ts";
import { resolveYurucommuBrowserPushConfig } from "../lib/browser-push.ts";

interface BrowserPushSettingsFeedback {
  onChanged: (state: "enabled" | "disabled") => void;
  onFailed: () => void;
}

export function createBrowserPushSettings({
  onChanged,
  onFailed,
}: BrowserPushSettingsFeedback) {
  const [pushConfig, setPushConfig] =
    createSignal<BrowserNotificationPushConfig | null>(null);
  const [pushState, setPushState] =
    createSignal<BrowserNotificationPushState>("unconfigured");
  const [pushBusy, setPushBusy] = createSignal(false);
  const [pushConfigResolved, setPushConfigResolved] = createSignal(false);
  const [pushRegistrationError, setPushRegistrationError] = createSignal(false);

  const initializePush = async () => {
    try {
      const config = await resolveYurucommuBrowserPushConfig();
      setPushConfig(config);
      let state = await getBrowserNotificationPushState(config);
      if (config && state === "enabled") {
        state = await refreshBrowserNotificationPush(config);
      }
      setPushState(state);
    } catch {
      setPushRegistrationError(true);
      setPushState("disabled");
    } finally {
      setPushConfigResolved(true);
    }
  };

  const handleTogglePush = async () => {
    const config = pushConfig();
    if (!config || pushBusy()) return;
    setPushBusy(true);
    setPushRegistrationError(false);
    try {
      const next =
        pushState() === "enabled"
          ? await disableBrowserNotificationPush(config)
          : (await enableBrowserNotificationPush(config)).state;
      setPushState(next);
      if (next === "enabled" || next === "disabled") {
        onChanged(next);
      }
    } catch (e) {
      console.error("Failed to update browser push:", e);
      setPushRegistrationError(true);
      onFailed();
    } finally {
      setPushBusy(false);
    }
  };

  return {
    pushState,
    pushBusy,
    pushConfigResolved,
    pushRegistrationError,
    initializePush,
    handleTogglePush,
  };
}
