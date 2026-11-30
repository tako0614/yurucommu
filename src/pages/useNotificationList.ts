import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js";
import type { Notification } from "../types/index.ts";
import type { Translate } from "../lib/i18n.tsx";
import { getAuthStrategy } from "../lib/plugin.ts";
import {
  fetchNotifications,
  getYurucommuApiTransport,
  markNotificationsRead,
} from "../lib/api.ts";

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
  filter: Accessor<NotificationFilter>;
  archived: Accessor<boolean>;
  mutationPending: () => boolean;
  refreshUnread: () => unknown;
  onScopeRetired: () => void;
  onError: (message: string) => void;
  t: Translate;
  auth: AuthScope;
  readNotifications?: typeof fetchNotifications;
  markRead?: typeof markNotificationsRead;
};

function mergeNotificationsById(
  prev: Notification[],
  next: Notification[],
): Notification[] {
  const prevById = new Map(prev.map((n) => [n.id, n]));
  return next.map((n) => {
    const old = prevById.get(n.id);
    return old && JSON.stringify(old) === JSON.stringify(n) ? old : n;
  });
}

export function useNotificationList(options: UseNotificationListOptions) {
  const { actor, authEpoch, hostedUser, logoutBusy, instance } = options.auth;
  const readNotifications = options.readNotifications ?? fetchNotifications;
  const markRead = options.markRead ?? markNotificationsRead;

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
    const strategy = getAuthStrategy();
    const transport = getYurucommuApiTransport();
    const url = transport.resolveUrl("/api/notifications");
    const readUrl = transport.resolveUrl("/api/notifications/read");
    return () =>
      mounted &&
      generation === scopeGeneration &&
      !!actorId &&
      !logoutBusy() &&
      actor()?.ap_id === actorId &&
      authEpoch() === epoch &&
      instance() === instanceId &&
      (hostedUser()?.id ?? null) === hostedUserId &&
      getAuthStrategy() === strategy &&
      getYurucommuApiTransport() === transport &&
      transport.resolveUrl("/api/notifications") === url &&
      transport.resolveUrl("/api/notifications/read") === readUrl;
  };

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [notifications, setNotifications] = createSignal<Notification[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [reloadKey, setReloadKey] = createSignal(0);
  const [hasMoreOlder, setHasMoreOlder] = createSignal(false);
  const [nextCursor, setNextCursor] = createSignal<string | null>(null);
  const [loadingOlder, setLoadingOlder] = createSignal(false);
  let listVersion = 0;
  let listScope: (() => boolean) | null = null;

  createEffect(() => {
    const currentFilter = options.filter();
    const archived = options.archived();
    reloadKey();
    listVersion++;

    if (listScope && !listScope()) {
      scopeGeneration++;
      options.onScopeRetired();
    }
    olderRequest++;
    setLoadingOlder(false);
    setNotifications([]);
    setHasMoreOlder(false);
    setNextCursor(null);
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
        setNotifications(data);
        setHasMoreOlder(hasMore);
        setNextCursor(pageCursor);

        const unread = archived ? [] : data.filter((n) => !n.read);
        if (unread.length > 0) {
          try {
            if (cancelled || !current()) return;
            await markRead(unread.map((n) => n.id));
            if (!cancelled && current()) {
              setNotifications((prev) =>
                prev.map((n) => (n.read ? n : { ...n, read: true })),
              );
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
    if (loadingOlder() || options.mutationPending()) return;
    const before = nextCursor();
    if (!before) return;
    const currentFilter = options.filter();
    const archived = options.archived();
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
        options.filter() !== currentFilter ||
        options.archived() !== archived ||
        reloadKey() !== key
      )
        return;
      setNotifications((prev) => {
        const ids = new Set(prev.map((n) => n.id));
        const fresh = older.filter((n) => !ids.has(n.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      setHasMoreOlder(hasMore);
      setNextCursor(pageCursor);

      const unread = archived ? [] : older.filter((n) => !n.read);
      if (unread.length > 0) {
        try {
          if (!current() || listVersion !== version) return;
          const ids = unread.map((n) => n.id);
          await markRead(ids);
          if (
            current() &&
            listVersion === version &&
            options.filter() === currentFilter &&
            options.archived() === archived &&
            reloadKey() === key
          ) {
            const marked = new Set(ids);
            setNotifications((prev) =>
              prev.map((n) =>
                !n.read && marked.has(n.id) ? { ...n, read: true } : n,
              ),
            );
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
        options.filter() === currentFilter &&
        options.archived() === archived &&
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
    if (loading() || loadError() || options.mutationPending()) return;
    const currentFilter = options.filter();
    const archived = options.archived();
    const version = listVersion;
    try {
      const { notifications: data } = await readNotifications({
        type: currentFilter === "all" ? undefined : currentFilter,
        archived,
      });
      if (
        !current() ||
        options.filter() !== currentFilter ||
        options.archived() !== archived ||
        listVersion !== version
      )
        return;
      setNotifications((prev) => {
        const merged = mergeNotificationsById(prev, data);
        const newIds = new Set(merged.map((n) => n.id));
        const boundary = data[data.length - 1];
        const older = boundary
          ? prev.filter(
              (n) =>
                !newIds.has(n.id) &&
                (n.created_at < boundary.created_at ||
                  (n.created_at === boundary.created_at && n.id < boundary.id)),
            )
          : [];
        return older.length > 0 ? [...merged, ...older] : merged;
      });

      const unread = archived ? [] : data.filter((n) => !n.read);
      if (unread.length > 0) {
        try {
          if (!current()) return;
          await markRead(unread.map((n) => n.id));
          if (
            current() &&
            options.filter() === currentFilter &&
            options.archived() === archived &&
            listVersion === version
          ) {
            const marked = new Set(unread.map((n) => n.id));
            setNotifications((prev) =>
              prev.map((n) =>
                n.read || !marked.has(n.id) ? n : { ...n, read: true },
              ),
            );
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
    notifications,
    setNotifications,
    loading,
    loadError,
    hasMoreOlder,
    setHasMoreOlder,
    nextCursor,
    setNextCursor,
    loadingOlder,
    retryLoad,
    loadOlder,
    refreshInPlace,
    captureCurrent,
    hasCurrentList: () => !!listScope?.(),
    invalidateList: () => {
      listVersion++;
    },
  };
}
