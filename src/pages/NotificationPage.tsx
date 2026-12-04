import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { useAtomValue, useSetAtom } from "solid-jotai";
import { refreshNotificationUnreadAtom } from "../atoms/notifications.ts";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import { handleTablistKeydown } from "../lib/tablistNav.ts";
import { createHorizontalScrollFade } from "../hooks/useHorizontalScrollFade.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useDocumentTitle } from "../lib/useDocumentTitle.ts";
import {
  HeartIcon,
  ReplyIcon,
  RepostIcon,
} from "../components/icons/SocialIcons.tsx";
import { InlineErrorBanner } from "../components/InlineErrorBanner.tsx";
import { InlineErrorRetry } from "../components/InlineErrorRetry.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { NotificationItem } from "../components/notifications/NotificationItem.tsx";
import {
  ArchiveIcon,
  FollowIcon,
  MentionIcon,
} from "../components/notifications/NotificationIcons.tsx";
import { PostSkeleton } from "../components/timeline/PostSkeleton.tsx";
import type { JSX } from "solid-js";
import {
  useNotificationList,
  type NotificationFilter,
} from "./useNotificationList.ts";

const BellIcon = (props: { class?: string; strokeWidth?: number }) => (
  <svg
    class={props.class ?? "w-10 h-10"}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={props.strokeWidth ?? 1.5}
      d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
    />
  </svg>
);

export function NotificationPage() {
  const tabScrollFade = createHorizontalScrollFade();
  const { t, language } = useI18n();
  useDocumentTitle(() => t("notifications.title"));
  const navigate = useNavigate();
  const refreshUnread = useSetAtom(refreshNotificationUnreadAtom);
  const actor = useAtomValue(actorAtom);
  const authEpoch = useAtomValue(authSessionEpochAtom);
  const hostedUser = useAtomValue(hostedUserAtom);
  const logoutBusy = useAtomValue(logoutBusyAtom);
  const instance = useAtomValue(selectedInstanceIdAtom);
  const [error, setError] = createSignal<string | null>(null);
  const clearError = () => setError(null);
  const {
    filter,
    selectFilter,
    viewArchived,
    toggleArchived,
    notifications,
    loading,
    loadError,
    hasMoreOlder,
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
  } = useNotificationList({
    refreshUnread,
    auth: { actor, authEpoch, hostedUser, logoutBusy, instance },
    onError: setError,
    t,
  });

  createEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshInPlace();
    };
    const onFocus = () => void refreshInPlace();
    document.addEventListener("visibilitychange", onVisible);
    globalThis.addEventListener("focus", onFocus);
    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisible);
      globalThis.removeEventListener("focus", onFocus);
    });
  });

  // Notifications are already filtered by the server
  const filteredNotifications = () => notifications();

  // A function (not a const built once) so the labels re-render reactively on
  // a language switch — a frozen array would keep the old locale's strings.
  const filterTabs = (): {
    key: NotificationFilter;
    label: string;
    icon: JSX.Element;
  }[] => [
    {
      key: "all",
      // Bell icon (consistent with the per-type tabs' SVG icons) instead of a
      // locale-dependent text glyph (「全」/"All") in the icon slot.
      label: t("notifications.filterAll"),
      icon: <BellIcon class="w-4 h-4" strokeWidth={2} />,
    },
    { key: "follow", label: t("profile.follow"), icon: <FollowIcon /> },
    {
      key: "like",
      label: t("posts.like"),
      icon: <HeartIcon class="w-4 h-4" filled stroke={false} />,
    },
    {
      key: "announce",
      label: t("posts.repost"),
      icon: <RepostIcon class="w-4 h-4" />,
    },
    {
      key: "mention",
      label: t("notifications.filterMention"),
      icon: <MentionIcon />,
    },
    {
      key: "reply",
      label: t("posts.reply"),
      icon: <ReplyIcon class="w-4 h-4" />,
    },
  ];

  return (
    <div class="flex flex-col h-full">
      <Show when={error()}>
        <InlineErrorBanner message={error()!} onClose={clearError} />
      </Show>
      {/* Header */}
      <header class="sticky top-0 bg-neutral-900/80 backdrop-blur-sm border-b border-neutral-800 z-10">
        <div class="flex items-center justify-between gap-2 px-4 py-3">
          <h1 class="text-xl font-bold">{t("notifications.title")}</h1>
          <div class="flex items-center gap-1">
            <Show when={archiveAllAvailable()}>
              <button
                type="button"
                onClick={handleArchiveAll}
                disabled={notificationMutationPending()}
                class="min-h-11 md:min-h-0 px-3 py-2 md:py-1.5 text-sm text-neutral-300 rounded-full hover:bg-neutral-800 transition-colors disabled:opacity-50"
              >
                {t("notifications.archiveAll")}
              </button>
            </Show>
            <button
              type="button"
              onClick={toggleArchived}
              disabled={notificationMutationPending()}
              aria-pressed={viewArchived()}
              class={`flex min-h-11 md:min-h-0 items-center gap-1.5 px-3 py-2 md:py-1.5 text-sm rounded-full transition-colors disabled:opacity-50 ${
                viewArchived()
                  ? "bg-neutral-800 text-white"
                  : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
              }`}
            >
              <ArchiveIcon />
              <span>
                {viewArchived()
                  ? t("notifications.showInbox")
                  : t("notifications.showArchived")}
              </span>
            </button>
          </div>
        </div>
        {/* Filter tabs */}
        <div class="relative border-t border-neutral-800">
          <div
            ref={(el) => tabScrollFade.bind(el)}
            role="tablist"
            aria-label={t("notifications.title")}
            class="flex overflow-x-auto scrollbar-hide"
            onKeyDown={(e) => {
              if (notificationMutationPending()) return;
              const tabs = filterTabs();
              const cur = tabs.findIndex((tb) => tb.key === filter());
              handleTablistKeydown(e, tabs.length, cur < 0 ? 0 : cur, (i) =>
                selectFilter(tabs[i].key),
              );
            }}
          >
            <For each={filterTabs()}>
              {(tab) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter() === tab.key}
                  tabindex={filter() === tab.key ? 0 : -1}
                  disabled={notificationMutationPending()}
                  onClick={() => selectFilter(tab.key)}
                  class={`flex min-h-11 md:min-h-0 items-center gap-1.5 px-4 py-2.5 text-sm whitespace-nowrap transition-colors border-b-2 ${
                    filter() === tab.key
                      ? "text-white border-accent"
                      : "text-neutral-500 border-transparent hover:text-neutral-300"
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={tabScrollFade.canScrollLeft()}>
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-neutral-900 to-transparent"
            />
          </Show>
          <Show when={tabScrollFade.canScrollRight()}>
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-neutral-900 to-transparent"
            />
          </Show>
        </div>
      </header>

      {/* Notifications */}
      <div class="flex-1 overflow-y-auto">
        <Show
          when={!loadError()}
          fallback={
            <InlineErrorRetry
              message={loadError()!}
              retryLabel={t("common.retry")}
              onRetry={retryLoad}
            />
          }
        >
          <Show when={!loading()} fallback={<PostSkeleton count={6} />}>
            <Show
              when={filteredNotifications().length > 0}
              fallback={
                <EmptyState
                  icon={
                    viewArchived() ? (
                      <ArchiveIcon class="w-10 h-10" />
                    ) : (
                      <BellIcon />
                    )
                  }
                  title={
                    viewArchived()
                      ? t("notifications.emptyArchived")
                      : filter() === "all"
                        ? t("notifications.empty")
                        : t("notifications.emptyFiltered")
                  }
                  hint={
                    !viewArchived() && filter() === "all"
                      ? t("notifications.emptyHint")
                      : undefined
                  }
                />
              }
            >
              <For each={filteredNotifications()}>
                {(notification) => (
                  <NotificationItem
                    notification={notification}
                    archived={viewArchived()}
                    archiveBusy={archiving()[notification.id]}
                    followRequestBusy={pendingAction()[notification.id]}
                    onNavigate={navigate}
                    onArchive={() => handleArchiveToggle(notification)}
                    onFollowRequest={(action) =>
                      handleFollowRequest(notification, action)
                    }
                    t={t}
                    language={language()}
                  />
                )}
              </For>
              <Show when={hasMoreOlder()}>
                <div class="flex justify-center py-4">
                  <button
                    type="button"
                    onClick={loadOlder}
                    disabled={loadingOlder() || notificationMutationPending()}
                    class="min-h-11 md:min-h-0 rounded-full bg-neutral-800 px-4 py-2.5 md:py-1.5 text-sm text-neutral-300 hover:bg-neutral-700 transition-colors disabled:opacity-50"
                  >
                    {loadingOlder()
                      ? t("common.loading")
                      : t("notifications.loadOlder")}
                  </button>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}

export default NotificationPage;
