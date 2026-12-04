import type { Setter } from "solid-js";
import type { Notification } from "../types/index.ts";

interface NotificationListWindowWriters {
  setNotifications: Setter<Notification[]>;
  setHasMoreOlder: Setter<boolean>;
  setNextCursor: Setter<string | null>;
}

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

/** Publish changes to the visible window after the caller checks ownership. */
export function createNotificationListWindow({
  setNotifications,
  setHasMoreOlder,
  setNextCursor,
}: NotificationListWindowWriters) {
  const setContinuation = (hasMore: boolean, cursor: string | null) => {
    setHasMoreOlder(hasMore);
    setNextCursor(cursor);
  };

  const replacePage = (
    rows: Notification[],
    hasMore: boolean,
    cursor: string | null,
  ) => {
    setNotifications(rows);
    setContinuation(hasMore, cursor);
  };

  return {
    replacePage,
    appendOlderPage(
      rows: Notification[],
      hasMore: boolean,
      cursor: string | null,
    ) {
      setNotifications((prev) => {
        const ids = new Set(prev.map((n) => n.id));
        const fresh = rows.filter((n) => !ids.has(n.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      setContinuation(hasMore, cursor);
    },
    mergeHead(rows: Notification[]) {
      setNotifications((prev) => {
        const merged = mergeNotificationsById(prev, rows);
        const newIds = new Set(merged.map((n) => n.id));
        const boundary = rows[rows.length - 1];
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
    },
    applyReadReceipt(marked?: ReadonlySet<string>) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.read || (marked && !marked.has(n.id)) ? n : { ...n, read: true },
        ),
      );
    },
    remove(notification: Notification) {
      setNotifications((prev) => prev.filter((n) => n.id !== notification.id));
    },
    clear() {
      replacePage([], false, null);
    },
  };
}
