import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js";
import type { Notification } from "../types/index.ts";
import type { Translate } from "../lib/i18n.tsx";
import {
  acceptFollowRequest,
  archiveAllNotifications,
  archiveNotifications,
  fetchNotifications,
  markNotificationsRead,
  rejectFollowRequest,
  unarchiveNotifications,
} from "../lib/api.ts";
import { captureConnectionEndpoints } from "../lib/connection-endpoints.ts";
import { createNotificationListWindow } from "./notification-list-window.ts";

export type NotificationFilter =
  "all" | "follow" | "like" | "announce" | "mention" | "reply";

type AuthScope = {
  actor: Accessor<{ ap_id: string } | null | undefined>;
  authEpoch: Accessor<number>;
  hostedUser: Accessor<{ id: string } | null | undefined>;
  logoutBusy: Accessor<boolean>;
  instance: Accessor<string | null | undefined>;
};

type UseNotificationListOptions = {
  refreshUnread: () => unknown;
  onError: (message: string) => void;
  t: Translate;
  auth: AuthScope;
  readNotifications?: typeof fetchNotifications;
  markRead?: typeof markNotificationsRead;
};

export function useNotificationList(options: UseNotificationListOptions) {
  const { actor, authEpoch, hostedUser, logoutBusy, instance } = options.auth;
  const readNotifications = options.readNotifications ?? fetchNotifications;
  const markRead = options.markRead ?? markNotificationsRead;
  const [filter, selectFilter] = createSignal<NotificationFilter>("all");
  const [viewArchived, setViewArchived] = createSignal(false);
  const toggleArchived = () => setViewArchived((archived) => !archived);

  let mounted = true;
  let scopeGeneration = 0;
  let olderRequest = 0;
  onCleanup(() => {
    mounted = false;
  });

  const captureCurrent = () => {
    const generation = scopeGeneration;
    const actorId = actor()?.ap_id;
    const epoch = authEpoch();
    const instanceId = instance();
    const hostedUserId = hostedUser()?.id ?? null;
    const sameConnection = captureConnectionEndpoints(() => [
      "/api/notifications",
      "/api/notifications/read",
    ]);
    return () =>
      mounted &&
      generation === scopeGeneration &&
      !!actorId &&
      !logoutBusy() &&
      actor()?.ap_id === actorId &&
      authEpoch() === epoch &&
      instance() === instanceId &&
      (hostedUser()?.id ?? null) === hostedUserId &&
      sameConnection();
  };

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [notifications, setNotifications] = createSignal<Notification[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [reloadKey, setReloadKey] = createSignal(0);
  const [hasMoreOlder, setHasMoreOlder] = createSignal(false);
  const [nextCursor, setNextCursor] = createSignal<string | null>(null);
  const [loadingOlder, setLoadingOlder] = createSignal(false);
  const [pendingAction, setPendingAction] = createSignal<
    Record<string, boolean>
  >({});
  const [archivingAll, setArchivingAll] = createSignal(false);
  const [archiving, setArchiving] = createSignal<Record<string, boolean>>({});
  const notificationMutationPending = () =>
    archivingAll() ||
    Object.values(archiving()).some(Boolean) ||
    Object.values(pendingAction()).some(Boolean);
  let listVersion = 0;
  let listScope: (() => boolean) | null = null;

  const listWindow = createNotificationListWindow({
    setNotifications,
    setHasMoreOlder,
    setNextCursor,
  });

  const captureMutation = () => {
    const current = captureCurrent();
    return listScope?.() && current() ? current : null;
  };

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
    listVersion++;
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
      void options.refreshUnread();
      // An older page may have re-added the row while the write was pending.
      listWindow.remove(notification);
    } catch (e) {
      if (!current()) return;
      console.error("Failed to (un)archive notification:", e);
      options.onError(
        options.t(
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

  // The bulk endpoint archives every type, including rows hidden by a filter.
  const archiveAllAvailable = () =>
    !viewArchived() && filter() === "all" && notifications().length > 0;

  const handleArchiveAll = async () => {
    const current = captureMutation();
    if (!current || notificationMutationPending() || !archiveAllAvailable())
      return;
    listVersion++;
    setArchivingAll(true);

    try {
      await archiveAllNotifications();
      if (!current()) return;
      void options.refreshUnread();
      listWindow.clear();
    } catch (e) {
      if (!current()) return;
      console.error("Failed to archive all notifications:", e);
      options.onError(options.t("notifications.archiveAllFailed"));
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
    listVersion++;
    setPendingAction((prev) => ({ ...prev, [notification.id]: true }));

    try {
      if (action === "accept") {
        await acceptFollowRequest(notification.actor.ap_id);
      } else {
        await rejectFollowRequest(notification.actor.ap_id);
      }
      if (!current()) return;
      listVersion++;
      listWindow.remove(notification);
      void options.refreshUnread();
    } catch (e) {
      if (!current()) return;
      console.error("Failed to handle follow request:", e);
      options.onError(options.t("common.error"));
    } finally {
      if (current()) {
        setPendingAction((prev) => ({ ...prev, [notification.id]: false }));
      }
    }
  };

  createEffect(() => {
    const currentFilter = filter();
    const archived = viewArchived();
    reloadKey();
    listVersion++;

    if (listScope && !listScope()) {
      scopeGeneration++;
      setPendingAction({});
      setArchiving({});
      setArchivingAll(false);
    }
    olderRequest++;
    setLoadingOlder(false);
    listWindow.clear();
    setLoadError(null);
    setLoading(true);

    let cancelled = false;
    const current = captureCurrent();
    listScope = current;
    if (!current()) {
      setLoading(false);
      return;
    }

    const loadNotifications = async () => {
      if (!current()) return;
      try {
        const {
          notifications: data,
          hasMore,
          nextCursor: pageCursor,
        } = await readNotifications({
          type: currentFilter === "all" ? undefined : currentFilter,
          archived,
        });
        if (cancelled || !current()) return;
        listWindow.replacePage(data, hasMore, pageCursor);

        const unread = archived ? [] : data.filter((n) => !n.read);
        if (unread.length > 0) {
          try {
            if (cancelled || !current()) return;
            await markRead(unread.map((n) => n.id));
            if (!cancelled && current()) {
              listWindow.applyReadReceipt();
              void options.refreshUnread();
            }
          } catch (markErr) {
            console.error("Failed to mark notifications read:", markErr);
          }
        }
      } catch (e) {
        if (!cancelled && current()) {
          console.error("Failed to load notifications:", e);
          setLoadError(options.t("common.loadFailed"));
        }
      } finally {
        if (!cancelled && current()) setLoading(false);
      }
    };

    void loadNotifications();
    onCleanup(() => {
      cancelled = true;
      listVersion++;
    });
  });

  const retryLoad = () => setReloadKey((key) => key + 1);

  const loadOlder = async () => {
    const current = captureCurrent();
    if (!listScope?.() || !current()) return;
    if (loadingOlder() || notificationMutationPending()) return;
    const before = nextCursor();
    if (!before) return;
    const currentFilter = filter();
    const archived = viewArchived();
    const key = reloadKey();
    const version = listVersion;
    const request = ++olderRequest;
    setLoadingOlder(true);
    try {
      const {
        notifications: older,
        hasMore,
        nextCursor: pageCursor,
      } = await readNotifications({
        type: currentFilter === "all" ? undefined : currentFilter,
        before,
        archived,
      });
      if (
        !current() ||
        listVersion !== version ||
        filter() !== currentFilter ||
        viewArchived() !== archived ||
        reloadKey() !== key
      )
        return;
      listWindow.appendOlderPage(older, hasMore, pageCursor);

      const unread = archived ? [] : older.filter((n) => !n.read);
      if (unread.length > 0) {
        try {
          if (!current() || listVersion !== version) return;
          const ids = unread.map((n) => n.id);
          await markRead(ids);
          if (
            current() &&
            listVersion === version &&
            filter() === currentFilter &&
            viewArchived() === archived &&
            reloadKey() === key
          ) {
            const marked = new Set(ids);
            listWindow.applyReadReceipt(marked);
            void options.refreshUnread();
          }
        } catch (markErr) {
          console.error("Failed to mark older notifications read:", markErr);
        }
      }
    } catch (e) {
      console.error("Failed to load older notifications:", e);
      if (
        current() &&
        listVersion === version &&
        filter() === currentFilter &&
        viewArchived() === archived &&
        reloadKey() === key
      ) {
        options.onError(options.t("common.error"));
      }
    } finally {
      if (current() && request === olderRequest) setLoadingOlder(false);
    }
  };

  const refreshInPlace = async () => {
    const current = captureCurrent();
    if (!current()) return;
    if (!listScope?.()) {
      retryLoad();
      return;
    }
    if (loading() || loadError() || notificationMutationPending()) return;
    const currentFilter = filter();
    const archived = viewArchived();
    const version = listVersion;
    try {
      const { notifications: data } = await readNotifications({
        type: currentFilter === "all" ? undefined : currentFilter,
        archived,
      });
      if (
        !current() ||
        filter() !== currentFilter ||
        viewArchived() !== archived ||
        listVersion !== version
      )
        return;
      listWindow.mergeHead(data);

      const unread = archived ? [] : data.filter((n) => !n.read);
      if (unread.length > 0) {
        try {
          if (!current()) return;
          await markRead(unread.map((n) => n.id));
          if (
            current() &&
            filter() === currentFilter &&
            viewArchived() === archived &&
            listVersion === version
          ) {
            const marked = new Set(unread.map((n) => n.id));
            listWindow.applyReadReceipt(marked);
            void options.refreshUnread();
          }
        } catch (markErr) {
          console.error("Failed to mark notifications read:", markErr);
        }
      }
    } catch (e) {
      console.error("Failed to refresh notifications:", e);
    }
  };

  return {
    filter,
    selectFilter,
    viewArchived,
    toggleArchived,
    notifications,
    loading,
    loadError,
    hasMoreOlder,
    nextCursor,
    loadingOlder,
    retryLoad,
    loadOlder,
    refreshInPlace,
    pendingAction,
    archiving,
    notificationMutationPending,
    archiveAllAvailable,
    handleArchiveToggle,
    handleArchiveAll,
    handleFollowRequest,
  };
}
