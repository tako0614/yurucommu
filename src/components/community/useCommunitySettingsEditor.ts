import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  type Accessor,
} from "solid-js";
import {
  updateCommunitySettings,
  type CommunityDetail,
  type CommunitySettings,
} from "../../lib/api.ts";
import { uploadProductMedia } from "../../lib/media-upload.ts";
import type { Translate } from "../../lib/i18n.tsx";
import { pushToast, type ToastWriter } from "../../atoms/toast.ts";
import {
  initialCommunitySettingsForm,
  isCommunitySettingsDirty,
} from "./communitySettingsDirty.ts";

interface CommunitySettingsEditorOptions {
  community: Accessor<CommunityDetail | null>;
  onAcknowledged: (updated: CommunityDetail) => void;
  t: Translate;
  writeToast: ToastWriter;
}

/** Owns one route's settings draft, icon preview, upload and save lifecycle. */
export function useCommunitySettingsEditor({
  community,
  onAcknowledged,
  t,
  writeToast,
}: CommunitySettingsEditorOptions) {
  const [settingsForm, setSettingsForm] = createSignal<CommunitySettings>({});
  const [savingSettings, setSavingSettings] = createSignal(false);
  const [settingsError, setSettingsError] = createSignal<string | null>(null);
  const [uploadingIcon, setUploadingIcon] = createSignal(false);
  const [iconPreview, setIconPreview] = createSignal<string | null>(null);

  const isSettingsDirty = createMemo(() =>
    isCommunitySettingsDirty(
      community(),
      settingsForm(),
      Boolean(iconPreview()),
    ),
  );

  const clearIconPreview = () => {
    const preview = iconPreview();
    if (preview) {
      URL.revokeObjectURL(preview);
      setIconPreview(null);
    }
  };

  const resetCommunitySettings = () => {
    const comm = community();
    if (comm) {
      setSettingsForm(initialCommunitySettingsForm(comm));
    }
    clearIconPreview();
    setSettingsError(null);
  };

  const clearForRouteChange = () => {
    clearIconPreview();
    setSettingsError(null);
  };

  // Keep the route's original AP ID source and Solid `on` scheduling. A same-ID
  // community object replacement can still rerun this callback.
  createEffect(
    on(
      () => community()?.ap_id,
      () => {
        const comm = community();
        if (comm) {
          setSettingsForm(initialCommunitySettingsForm(comm));
        }
      },
    ),
  );

  onCleanup(() => {
    clearIconPreview();
  });

  const handleIconUpload = async (
    e: Event & { currentTarget: HTMLInputElement },
  ) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file || uploadingIcon()) {
      input.value = "";
      return;
    }

    setUploadingIcon(true);
    try {
      const result = await uploadProductMedia(file);
      setSettingsForm((prev) => ({ ...prev, icon_url: result.url }));
      // Revoke old ObjectURL before creating a new one
      const oldPreview = iconPreview();
      if (oldPreview) {
        URL.revokeObjectURL(oldPreview);
      }
      setIconPreview(URL.createObjectURL(file));
    } catch {
      setSettingsError(t("community.iconUploadFailed"));
    } finally {
      input.value = "";
      setUploadingIcon(false);
    }
  };

  const handleSaveSettings = async () => {
    const comm = community();
    if (!comm || savingSettings()) return;
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const normalizedSettings: CommunitySettings = {
        ...settingsForm(),
        display_name:
          settingsForm().display_name !== undefined
            ? settingsForm().display_name!.trim()
            : undefined,
        summary:
          settingsForm().summary !== undefined
            ? settingsForm().summary!.trim()
            : undefined,
      };
      await updateCommunitySettings(comm.name, normalizedSettings);
      // Update the public profile before resetting the editor to the ACKed data.
      const updatedComm: CommunityDetail = {
        ...comm,
        display_name: normalizedSettings.display_name ?? comm.display_name,
        summary: normalizedSettings.summary ?? comm.summary,
        icon_url: normalizedSettings.icon_url ?? comm.icon_url,
        visibility: normalizedSettings.visibility ?? comm.visibility,
        join_policy: normalizedSettings.join_policy ?? comm.join_policy,
        post_policy: normalizedSettings.post_policy ?? comm.post_policy,
      };
      onAcknowledged(updatedComm);
      setSettingsForm(initialCommunitySettingsForm(updatedComm));
      // Cleanup ObjectURL and clear preview after successful save
      clearIconPreview();
      pushToast(writeToast, t("feedback.settingsSaved"), { kind: "success" });
    } catch {
      setSettingsError(t("feedback.settingsFailed"));
      pushToast(writeToast, t("feedback.settingsFailed"), { kind: "error" });
    } finally {
      setSavingSettings(false);
    }
  };

  return {
    settingsForm,
    setSettingsForm,
    savingSettings,
    settingsError,
    uploadingIcon,
    iconPreview,
    isSettingsDirty,
    resetCommunitySettings,
    clearForRouteChange,
    handleIconUpload,
    handleSaveSettings,
  };
}
