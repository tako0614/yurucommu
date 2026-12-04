import { createSignal, type Accessor } from "solid-js";
import type { Notification } from "../types/index.ts";
import type { Translate } from "../lib/i18n.tsx";
import {
  acceptFollowRequest,
  archiveAllNotifications,
  archiveNotifications,
  rejectFollowRequest,
  unarchiveNotifications,
} from "../lib/api.ts";
import type { createNotificationListWindow } from "./notification-list-window.ts";

interface NotificationMutationsOptions {
  captureMutation: () => (() => boolean) | null;
  invalidateListReads: () => void;
  viewArchived: Accessor<boolean>;
  archiveAllAvailable: Accessor<boolean>;
  listWindow: Pick<
    ReturnType<typeof createNotificationListWindow>,
    "remove" | "clear"
  >;
  retryLoad: () => void;
  effects: {
    refreshUnread: () => unknown;
    onError: (message: string) => void;
    t: Translate;
  };
}

export function createNotificationMutations({
  captureMutation,
  invalidateListReads,
  viewArchived,
  archiveAllAvailable,
  listWindow,
  retryLoad,
  effects,
}: NotificationMutationsOptions) {
  const [pendingAction, setPendingAction] = createSignal<
    Record<string, boolean>
  >({});
  const [archivingAll, setArchivingAll] = createSignal(false);
  const [archiving, setArchiving] = createSignal<Record<string, boolean>>({});
  const notificationMutationPending = () =>
    archivingAll() ||
    Object.values(archiving()).some(Boolean) ||
    Object.values(pendingAction()).some(Boolean);

  const handleArchiveToggle = async (notification: Notification) => {
    const current = captureMutation();
    if (
      !current ||
      archivingAll() ||
      archiving()[notification.id] ||
      pendingAction()[notification.id]
    )
      return;
    const wasArchived = viewArchived();
    invalidateListReads();
    setArchiving((prev) => ({ ...prev, [notification.id]: true }));
    listWindow.remove(notification);

    try {
      if (wasArchived) {
        await unarchiveNotifications([notification.id]);
      } else {
        await archiveNotifications([notification.id]);
      }
      if (!current()) return;
      // Archiving an unread item lowers the count.
      void effects.refreshUnread();
      // An older page may have re-added the row while the write was pending.
      listWindow.remove(notification);
    } catch (e) {
      if (!current()) return;
      console.error("Failed to (un)archive notification:", e);
      effects.onError(
        effects.t(
          wasArchived
            ? "notifications.unarchiveFailed"
            : "notifications.archiveFailed",
        ),
      );
      retryLoad();
    } finally {
      if (!current()) return;
      setArchiving((prev) => {
        const next = { ...prev };
        delete next[notification.id];
        return next;
      });
    }
  };

  const handleArchiveAll = async () => {
    const current = captureMutation();
    if (!current || notificationMutationPending() || !archiveAllAvailable())
      return;
    invalidateListReads();
    setArchivingAll(true);

    try {
      await archiveAllNotifications();
      if (!current()) return;
      void effects.refreshUnread();
      listWindow.clear();
    } catch (e) {
      if (!current()) return;
      console.error("Failed to archive all notifications:", e);
      effects.onError(effects.t("notifications.archiveAllFailed"));
      retryLoad();
    } finally {
      if (current()) setArchivingAll(false);
    }
  };

  const handleFollowRequest = async (
    notification: Notification,
    action: "accept" | "reject",
  ) => {
    const current = captureMutation();
    if (
      !current ||
      viewArchived() ||
      pendingAction()[notification.id] ||
      archivingAll() ||
      archiving()[notification.id]
    )
      return;
    invalidateListReads();
    setPendingAction((prev) => ({ ...prev, [notification.id]: true }));

    try {
      if (action === "accept") {
        await acceptFollowRequest(notification.actor.ap_id);
      } else {
        await rejectFollowRequest(notification.actor.ap_id);
      }
      if (!current()) return;
      invalidateListReads();
      listWindow.remove(notification);
      void effects.refreshUnread();
    } catch (e) {
      if (!current()) return;
      console.error("Failed to handle follow request:", e);
      effects.onError(effects.t("common.error"));
    } finally {
      if (current()) {
        setPendingAction((prev) => ({ ...prev, [notification.id]: false }));
      }
    }
  };

  const resetMutations = () => {
    setPendingAction({});
    setArchiving({});
    setArchivingAll(false);
  };

  return {
    pendingAction,
    archiving,
    notificationMutationPending,
    handleArchiveToggle,
    handleArchiveAll,
    handleFollowRequest,
    resetMutations,
  };
}
