import type { Component } from "solid-js";
import type { TranslationKey } from "../../i18n/state.ts";
import {
  CreateNavIcon,
  HomeNavIcon,
  MessagesNavIcon,
  ProfileNavIcon,
  ActivityNavIcon,
  SearchNavIcon,
} from "./NavIcons.tsx";

// Primary navigation model. Desktop keeps the fuller app map, while mobile uses
// a reduced X-like bottom bar and leaves compose/profile to the floating action
// button and account menu.
export interface NavItem {
  id: "home" | "search" | "create" | "messages" | "activity" | "profile";
  // Icons receive an `active` flag so projections can render a filled vs.
  // outlined glyph.
  icon: Component<{ active: boolean }>;
  labelKey: TranslationKey;
  // Exactly one of `route` / `onAction` is set.
  route?: string;
  // Center affordance: handled by the host (opens the post composer for now).
  onAction?: "create";
  // Surfaces an unread badge. The count source depends on `id`: the activity
  // item uses the notification unread count, the messages item uses the DM
  // unread count.
  badge?: boolean;
}

const NAV_ITEM = {
  home: { id: "home", icon: HomeNavIcon, labelKey: "nav.home", route: "/" },
  search: {
    id: "search",
    icon: SearchNavIcon,
    labelKey: "nav.search",
    route: "/search",
  },
  create: {
    id: "create",
    icon: CreateNavIcon,
    labelKey: "posts.post",
    onAction: "create",
  },
  messages: {
    id: "messages",
    icon: MessagesNavIcon,
    labelKey: "nav.messages",
    route: "/dm",
    badge: true,
  },
  activity: {
    id: "activity",
    icon: ActivityNavIcon,
    labelKey: "nav.notifications",
    route: "/notifications",
    badge: true,
  },
  profile: {
    id: "profile",
    icon: ProfileNavIcon,
    labelKey: "nav.profile",
    route: "/profile",
  },
} satisfies Record<NavItem["id"], NavItem>;

export const NAV_ITEMS: NavItem[] = [
  NAV_ITEM.home,
  NAV_ITEM.search,
  NAV_ITEM.create,
  NAV_ITEM.messages,
  NAV_ITEM.activity,
  NAV_ITEM.profile,
];

export const MOBILE_NAV_ITEMS: NavItem[] = [
  NAV_ITEM.home,
  NAV_ITEM.search,
  NAV_ITEM.activity,
  NAV_ITEM.messages,
];
