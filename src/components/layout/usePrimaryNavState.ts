import type { Accessor } from "solid-js";
import { useAtomValue } from "solid-jotai";
import { dmUnreadCountAtom } from "../../atoms/dm-unread.ts";
import { notificationUnreadAtom } from "../../atoms/notifications.ts";
import type { Translate } from "../../i18n/state.ts";
import type { NavItem } from "./navItems.ts";

export function usePrimaryNavState(pathname: Accessor<string>, t: Translate) {
  const unreadCount = useAtomValue(notificationUnreadAtom);
  const dmUnread = useAtomValue(dmUnreadCountAtom);

  const active = (item: NavItem) => {
    const route = item.route;
    if (route === undefined) return false;
    // /profile is the actor's own page; a profile link must not highlight it.
    if (route === "/" || route === "/profile") return pathname() === route;
    return pathname().startsWith(route);
  };

  const badgeCount = (item: NavItem) =>
    item.id === "messages" ? dmUnread() : unreadCount();
  const hasBadge = (item: NavItem) => item.badge && badgeCount(item) > 0;
  const badgeLabel = (item: NavItem) => {
    const name =
      item.id === "messages" ? t("nav.messages") : t("nav.notifications");
    return t("nav.unreadBadge")
      .replace("{label}", name)
      .replace("{count}", String(badgeCount(item)));
  };

  return { active, badgeCount, badgeLabel, hasBadge };
}
