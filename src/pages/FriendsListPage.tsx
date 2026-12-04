import { createSignal, For, onMount, Show } from "solid-js";
import { A, useNavigate, useSearchParams } from "@solidjs/router";
import { useRequiredActor } from "../hooks/useRequiredActor.ts";
import { createFriendsListReadWindow } from "./createFriendsListReadWindow.ts";
import type { FollowListDirection } from "./follow-list-page.ts";
import { handleTablistKeydown } from "../lib/tablistNav.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useDocumentTitle } from "../lib/useDocumentTitle.ts";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { InlineErrorBanner } from "../components/InlineErrorBanner.tsx";
import { InlineErrorRetry } from "../components/InlineErrorRetry.tsx";
import { isComposingKey } from "../lib/ime.ts";
import { UserListSkeleton } from "../components/skeletons/PageSkeletons.tsx";

const BackIcon = () => (
  <svg
    class="w-5 h-5"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M10 19l-7-7m0 0l7-7m-7 7h18"
    />
  </svg>
);

const MessageIcon = () => (
  <svg
    class="w-5 h-5"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
    />
  </svg>
);

const SearchIcon = () => (
  <svg
    class="w-5 h-5"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
    />
  </svg>
);

export function FriendsListPage() {
  const actor = useRequiredActor();
  const { t } = useI18n();
  useDocumentTitle(() => t("friends.title"));
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab: FollowListDirection =
    searchParams.tab === "followers" ? "followers" : "following";
  const [activeTab, setActiveTab] =
    createSignal<FollowListDirection>(initialTab);
  const {
    error,
    clearError,
    loadError,
    hasBlockingLoadError,
    loadFriends,
    loadMore,
    loading,
    loadingMore,
    activeHasMore,
    activeRows,
    total,
  } = createFriendsListReadWindow({
    actorId: () => actor.ap_id,
    activeTab,
    loadFailedMessage: () => t("common.loadFailed"),
  });
  const [searchQuery, setSearchQuery] = createSignal("");
  let searchInputRef: HTMLInputElement | undefined;

  onMount(() => {
    setSearchQuery("");
    loadFriends();
  });

  const handleStartDM = (friendApId: string) => {
    navigate(`/dm?c=${encodeURIComponent(friendApId)}`);
  };

  const filteredList = () => {
    const query = searchQuery();
    const list = activeRows();
    return query
      ? list.filter(
          (f) =>
            f.name?.toLowerCase().includes(query.toLowerCase()) ||
            f.preferred_username.toLowerCase().includes(query.toLowerCase()) ||
            f.username.toLowerCase().includes(query.toLowerCase()),
        )
      : list;
  };

  return (
    <div class="flex flex-col h-full">
      <Show when={error()}>
        <InlineErrorBanner message={error()!} onClose={clearError} />
      </Show>
      {/* Header */}
      <header class="sticky top-0 bg-neutral-900/80 backdrop-blur-sm border-b border-neutral-800 z-10">
        <div class="flex items-center gap-4 px-4 py-1.5">
          <button
            onClick={() => navigate(-1)}
            aria-label={t("common.back")}
            class="-ml-2 flex min-h-11 min-w-11 items-center justify-center rounded-full transition-colors hover:bg-neutral-800"
          >
            <BackIcon />
          </button>
          <h1 class="text-xl font-bold">{t("friends.title")}</h1>
        </div>

        {/* Tabs */}
        <div
          class="flex border-t border-neutral-800"
          role="tablist"
          aria-label={t("friends.title")}
          onKeyDown={(e) =>
            handleTablistKeydown(
              e,
              2,
              activeTab() === "following" ? 0 : 1,
              (i) => setActiveTab(i === 0 ? "following" : "followers"),
            )
          }
        >
          <button
            role="tab"
            aria-selected={activeTab() === "following"}
            tabindex={activeTab() === "following" ? 0 : -1}
            onClick={() => setActiveTab("following")}
            class={`flex-1 py-3 text-center font-medium relative transition-colors ${
              activeTab() === "following"
                ? "text-white"
                : "text-neutral-500 hover:bg-neutral-800/50"
            }`}
          >
            {t("profile.following")} ({total("following")})
            <Show when={activeTab() === "following"}>
              <div class="absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-1 bg-accent rounded-full" />
            </Show>
          </button>
          <button
            role="tab"
            aria-selected={activeTab() === "followers"}
            tabindex={activeTab() === "followers" ? 0 : -1}
            onClick={() => setActiveTab("followers")}
            class={`flex-1 py-3 text-center font-medium relative transition-colors ${
              activeTab() === "followers"
                ? "text-white"
                : "text-neutral-500 hover:bg-neutral-800/50"
            }`}
          >
            {t("profile.followers")} ({total("followers")})
            <Show when={activeTab() === "followers"}>
              <div class="absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-1 bg-accent rounded-full" />
            </Show>
          </button>
        </div>
      </header>

      {/* Search */}
      <div class="px-4 py-3 border-b border-neutral-800">
        <div class="flex items-center gap-2 rounded-full border border-neutral-700/80 bg-neutral-800 px-4 transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
          <SearchIcon />
          <input
            ref={searchInputRef}
            type="text"
            data-search-input
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !isComposingKey(e) && searchQuery()) {
                e.preventDefault();
                e.stopPropagation();
                setSearchQuery("");
              }
            }}
            placeholder={t("friends.searchPlaceholder")}
            aria-label={t("common.search")}
            class="flex-1 min-h-11 md:min-h-0 py-2.5 md:py-2 bg-transparent text-white placeholder-neutral-500 outline-none"
          />
          <Show when={searchQuery()}>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                searchInputRef?.focus();
              }}
              aria-label={t("search.clear")}
              class="-mr-2 flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 md:-mr-1.5 md:min-h-0 md:min-w-0 md:p-1.5 text-neutral-400 transition-colors hover:bg-neutral-700/60 hover:text-white"
            >
              <svg
                class="h-4 w-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </Show>
        </div>
      </div>

      {/* List */}
      <div class="flex-1 overflow-y-auto">
        <Show
          when={!hasBlockingLoadError()}
          fallback={
            <InlineErrorRetry
              message={loadError()!}
              retryLabel={t("common.retry")}
              onRetry={loadFriends}
            />
          }
        >
          <Show when={!loading()} fallback={<UserListSkeleton count={6} />}>
            <Show
              when={filteredList().length > 0}
              fallback={
                <div class="p-8 text-center text-neutral-500">
                  {searchQuery()
                    ? t("common.noResults")
                    : activeTab() === "following"
                      ? t("friends.notFollowing")
                      : t("friends.noFollowers")}
                </div>
              }
            >
              <For each={filteredList()}>
                {(friend) => (
                  <div class="flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors">
                    <A href={`/profile/${encodeURIComponent(friend.ap_id)}`}>
                      <UserAvatar
                        avatarUrl={friend.icon_url}
                        name={friend.name || friend.preferred_username}
                        size={48}
                      />
                    </A>
                    <A
                      href={`/profile/${encodeURIComponent(friend.ap_id)}`}
                      class="flex-1 min-w-0"
                    >
                      <div class="font-bold text-white truncate">
                        {friend.name || friend.preferred_username}
                      </div>
                      <div class="text-neutral-500 truncate">
                        @{friend.username}
                      </div>
                    </A>
                    <button
                      onClick={() => handleStartDM(friend.ap_id)}
                      aria-label={t("friends.sendMessage")}
                      class="flex min-h-11 min-w-11 items-center justify-center p-2 md:min-h-0 md:min-w-0 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-full transition-colors"
                      title={t("friends.sendMessage")}
                    >
                      <MessageIcon />
                    </button>
                  </div>
                )}
              </For>
              {/* Load-more only when not searching (search filters the loaded
                  set; loading more pages lets the user reach entries past the
                  first page so they become searchable too). */}
              <Show when={activeHasMore() && !searchQuery()}>
                <button
                  onClick={() => void loadMore()}
                  disabled={loadingMore()}
                  class="w-full py-3 text-sm text-accent hover:bg-neutral-800/40 disabled:opacity-50"
                >
                  {loadingMore() ? t("common.loading") : t("common.loadMore")}
                </button>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}

export default FriendsListPage;
