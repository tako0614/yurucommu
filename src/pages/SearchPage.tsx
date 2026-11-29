import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { A, useLocation, useNavigate } from "@solidjs/router";
import { useAtomValue, useSetAtom, useStore } from "solid-jotai";
import { useRequiredActor } from "../hooks/useRequiredActor.ts";
import {
  CommunityDetail,
  fetchCommunities,
  fetchTrendingHashtags,
  getYurucommuApiTransport,
} from "../lib/api.ts";
import {
  searchLikeActorIdAtom,
  searchLikeScopeAtom,
  settleSearchLikeWhenReady,
} from "./searchLikeFollowRegistry.ts";
import {
  hasOtherSearchJoinWithName,
  missingSearchJoinOriginals,
  pendingSearchJoinOriginalsAtom,
  pendingSearchJoinsAtom,
  searchJoinKey,
  searchJoinReceiptsAtom,
  searchJoinReceipt,
  searchJoinScopeAtom,
} from "./searchCommunityJoinRegistry.ts";
import { createSearchCommunityJoinActions } from "./searchCommunityJoinActions.ts";
import { createSearchLikeFollowActions } from "./searchLikeFollowActions.ts";
import { createSearchResults, type SearchTab } from "./searchResults.ts";
import { scopeCommunitiesAtom } from "../atoms/scope.ts";
import { pushToast, toastsAtom } from "../atoms/toast.ts";
import {
  actorAtom,
  hostedUserAtom,
  instancesLoadingAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import { getAuthStrategy } from "../lib/plugin.ts";
import { handleTablistKeydown } from "../lib/tablistNav.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useDocumentTitle } from "../lib/useDocumentTitle.ts";
import { formatRelativeTime } from "../lib/datetime.ts";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { PostContent } from "../components/PostContent.tsx";
import { InlineErrorBanner } from "../components/InlineErrorBanner.tsx";
import { InlineErrorRetry } from "../components/InlineErrorRetry.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { PostSkeleton } from "../components/timeline/PostSkeleton.tsx";
import { PostVisibilityIndicator } from "../components/timeline/PostVisibilityIndicator.tsx";
import { isComposingKey } from "../lib/ime.ts";
import { HeartIcon } from "../components/icons/SocialIcons.tsx";
import {
  AttachmentGrid,
  MediaLightbox,
  useMediaLightbox,
} from "../components/MediaLightbox.tsx";

const SearchEmptyIcon = () => (
  <svg class="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={1.5}
      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
    />
  </svg>
);

const USER_SORTS = ["relevance", "followers", "recent"] as const;
const POST_SORTS = ["recent", "popular"] as const;

const CloseIcon = () => (
  <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M6 18L18 6M6 6l12 12"
    />
  </svg>
);

const SearchIcon = () => (
  <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
    />
  </svg>
);

export function SearchPage() {
  const actor = useRequiredActor();
  const store = useStore();
  const currentActor = useAtomValue(actorAtom);
  const currentInstance = useAtomValue(selectedInstanceIdAtom);
  const currentHostedUser = useAtomValue(hostedUserAtom);
  const instancesLoading = useAtomValue(instancesLoadingAtom);
  const pendingJoins = useAtomValue(pendingSearchJoinsAtom);
  const pendingJoinOriginals = useAtomValue(pendingSearchJoinOriginalsAtom);
  const joinReceipts = useAtomValue(searchJoinReceiptsAtom);
  const searchScope = useAtomValue(searchLikeScopeAtom);
  const joinScope = useAtomValue(searchJoinScopeAtom);
  const { t, language } = useI18n();
  const setToasts = useSetAtom(toastsAtom);
  // The owner's joined communities (single source of truth for membership).
  // Changes here (a join elsewhere in the app) mean the discover list is stale,
  // so it drives a re-fetch.
  const scopeCommunities = useAtomValue(scopeCommunitiesAtom);
  const lightbox = useMediaLightbox();
  const [error, setError] = createSignal<string | null>(null);
  const isJoinPending = (id: string) => {
    currentActor();
    currentInstance();
    currentHostedUser();
    return pendingJoins().has(searchJoinKey(store, id));
  };
  const joinReceipt = (id: string) => {
    currentActor();
    currentInstance();
    currentHostedUser();
    return searchJoinReceipt(joinReceipts(), searchJoinKey(store, id));
  };
  const hasOtherJoinWithName = (id: string, name: string) => {
    joinScope();
    return hasOtherSearchJoinWithName(
      pendingJoinOriginals(),
      joinReceipts(),
      id,
      name,
    );
  };
  const clearError = () => setError(null);
  const location = useLocation<{ focusSearch?: boolean }>();
  const navigate = useNavigate();
  let searchInputRef: HTMLInputElement | undefined;
  createEffect(() => {
    if (location.state?.focusSearch) {
      queueMicrotask(() => {
        if (searchInputRef?.isConnected) {
          searchInputRef.focus();
          searchInputRef.select();
        }
      });
      navigate(`${location.pathname}${location.search}`, {
        replace: true,
        state: {},
      });
    }
  });

  useDocumentTitle(() => {
    const query = lastQuery().trim();
    return searched() && query
      ? `${query} — ${t("nav.search")}`
      : t("nav.search");
  });
  const [communities, setCommunities] = createSignal<CommunityDetail[]>([]);
  // Distinguishes a failed community fetch from a genuinely-empty list, so a
  // transient /api/communities failure shows a retry instead of "no communities".
  const [communitiesError, setCommunitiesError] = createSignal<string | null>(
    null,
  );
  // A public list response does not identify its viewer. Keep an in-flight or
  // unresolved original visible even if that response says it is a member.
  const discoverCommunities = createMemo(() =>
    communities().filter((community) => {
      const receipt = joinReceipt(community.ap_id);
      if (receipt?.status === "joined")
        return !community.is_member && !isJoinPending(community.ap_id);
      return (
        !community.is_member || isJoinPending(community.ap_id) || !!receipt
      );
    }),
  );
  const missingJoinOriginals = createMemo(() => {
    joinScope();
    return missingSearchJoinOriginals(
      pendingJoinOriginals(),
      joinReceipts(),
      new Set(communities().map((community) => community.ap_id)),
    );
  });
  let mounted = true;
  let discoverReadGen = 0;
  onCleanup(() => {
    mounted = false;
    discoverReadGen++;
  });
  const {
    checkingJoinStatus,
    checkOriginalJoinStatus,
    originalJoinReadAria,
    originalJoinReadBusy,
    originalJoinReadText,
    handleJoin,
  } = createSearchCommunityJoinActions({
    store,
    communities,
    setCommunities,
    language,
    t,
    setToasts,
    isMounted: () => mounted,
    invalidateDiscoverRead: () => {
      discoverReadGen++;
    },
    settleWhenReady: settleSearchLikeWhenReady,
  });
  const [trendingHashtags, setTrendingHashtags] = createSignal<
    { tag: string; count: number }[]
  >([]);
  const [trendingError, setTrendingError] = createSignal<string | null>(null);

  // Pull the community list that backs the discover surface. Kept in a function
  // so it can be re-run when the list goes stale (window refocus, membership
  // change) rather than only once on mount.
  const refreshDiscoverCommunities = () => {
    const gen = ++discoverReadGen;
    let scope: symbol;
    let strategy: ReturnType<typeof getAuthStrategy>;
    let transport: ReturnType<typeof getYurucommuApiTransport>;
    let url: string;
    try {
      if (
        !store.get(searchLikeActorIdAtom) ||
        store.get(logoutBusyAtom) ||
        store.get(instancesLoadingAtom)
      )
        return;
      scope = store.get(searchLikeScopeAtom);
      strategy = getAuthStrategy();
      transport = getYurucommuApiTransport();
      url = transport.resolveUrl("/api/communities");
    } catch {
      if (mounted && gen === discoverReadGen)
        setCommunitiesError(t("common.loadFailed"));
      return;
    }
    const current = () => {
      try {
        return (
          mounted &&
          gen === discoverReadGen &&
          !store.get(logoutBusyAtom) &&
          !store.get(instancesLoadingAtom) &&
          store.get(searchLikeScopeAtom) === scope &&
          getAuthStrategy() === strategy &&
          getYurucommuApiTransport() === transport &&
          transport.resolveUrl("/api/communities") === url
        );
      } catch {
        return false;
      }
    };
    fetchCommunities()
      .then((list) => {
        if (!current()) return;
        setCommunities(list);
        setCommunitiesError(null);
      })
      .catch((e) => {
        if (!current()) return;
        console.error("Failed to fetch communities", e);
        setCommunitiesError(t("common.loadFailed"));
      });
  };

  let previousDiscoveryScope: symbol | undefined;
  let previousDiscoveryLoading = false;
  createEffect(() => {
    const nextScope = searchScope();
    const loading = instancesLoading();
    if (previousDiscoveryScope === undefined) {
      previousDiscoveryScope = nextScope;
      previousDiscoveryLoading = loading;
      return;
    }
    const changed = nextScope !== previousDiscoveryScope;
    const wasLoading = previousDiscoveryLoading;
    previousDiscoveryScope = nextScope;
    previousDiscoveryLoading = loading;
    if (changed || loading) discoverReadGen++;
    if (changed) {
      setCommunities([]);
      setCommunitiesError(null);
    }
    if (!loading && (changed || wasLoading)) refreshDiscoverCommunities();
  });

  // Trending fetch failure is surfaced with a retry — a swallowed error made
  // an outage indistinguishable from "nothing is trending".
  const refreshTrendingHashtags = () => {
    fetchTrendingHashtags(10)
      .then((tags) => {
        setTrendingHashtags(tags);
        setTrendingError(null);
      })
      .catch((e) => {
        console.error("Failed to fetch trending hashtags", e);
        setTrendingError(t("common.loadFailed"));
      });
  };

  onMount(() => {
    refreshTrendingHashtags();
    refreshDiscoverCommunities();
    loadFollowing();

    // Re-fetch when the tab regains focus so a join/leave that happened on
    // another surface (or device) doesn't leave a stale discover list.
    const onFocus = () => refreshDiscoverCommunities();
    globalThis.addEventListener("focus", onFocus);
    onCleanup(() => globalThis.removeEventListener("focus", onFocus));
  });

  // Re-fetch the discover list whenever joined-community membership changes
  // (e.g. a join from the ScopeBar/picker), so already-joined communities drop
  // out of discover without a manual reload. Skips the initial run since
  // onMount already fetches.
  let scopeHydrated = false;
  createEffect(() => {
    scopeCommunities();
    if (!scopeHydrated) {
      scopeHydrated = true;
      return;
    }
    refreshDiscoverCommunities();
  });

  const {
    searchQuery,
    setSearchQuery,
    searchTab,
    searchUsersResult,
    searchPostsResult,
    setSearchPostsResult,
    searching,
    searched,
    searchError,
    lastQuery,
    usersSort,
    postsSort,
    usersHasMore,
    postsHasMore,
    loadingMore,
    includeRemote,
    searchingRemote,
    filteredCommunities,
    lastQueryIsRemoteHandle,
    showRemoteHandlePrompt,
    performSearch,
    resortUsers,
    resortPosts,
    changeUsersSort,
    changePostsSort,
    toggleIncludeRemote,
    acceptRemoteHandlePrompt,
    resetSearch,
    clearSearch,
    submitSearch,
    selectSearchTab,
    loadMoreUsers,
    loadMorePosts,
    currentSearchGeneration,
  } = createSearchResults({ communities, t, setToasts });
  const {
    isFollowInFlight,
    needsFollowConfirmation,
    isLikePending,
    isFollowing,
    isFollowPending,
    loadFollowing,
    handleLike,
    handleFollow,
  } = createSearchLikeFollowActions({
    store,
    actorId: actor.ap_id,
    searchPostsResult,
    setSearchPostsResult,
    searchUsersResult,
    currentSearchGeneration,
    language,
    t,
    setToasts,
  });

  const sortLabel = (s: string): string => {
    switch (s) {
      case "relevance":
        return t("search.sortRelevance");
      case "followers":
        return t("search.sortFollowers");
      case "recent":
        return t("search.sortRecent");
      case "popular":
        return t("search.sortPopular");
      default:
        return s;
    }
  };

  const tabs = (): { key: SearchTab; label: string; count: number }[] => [
    {
      key: "users",
      label: t("nav.members"),
      count: searchUsersResult().length,
    },
    {
      key: "posts",
      label: t("profile.posts"),
      count: searchPostsResult().length,
    },
    {
      key: "communities",
      label: t("timeline.communities"),
      count: filteredCommunities().length,
    },
  ];

  return (
    <div class="flex flex-col h-full bg-neutral-900">
      <Show when={error()}>
        <InlineErrorBanner message={error()!} onClose={clearError} />
      </Show>

      {/* Header with Search */}
      <header class="sticky top-0 bg-neutral-900/80 backdrop-blur-sm border-b border-neutral-800 z-10">
        <h1 class="sr-only">{t("nav.search")}</h1>
        <div class="px-4 py-3">
          <form
            class="flex items-center gap-2 rounded-lg border border-neutral-700/80 bg-neutral-800 px-3 transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent"
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch(searchQuery());
            }}
          >
            <button
              type="submit"
              aria-label={t("common.search")}
              class="-ml-2 flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 md:-ml-1.5 md:min-h-0 md:min-w-0 md:p-1.5 text-neutral-400 transition-colors hover:bg-neutral-700/60 hover:text-white"
            >
              <SearchIcon />
            </button>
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
                  clearSearch();
                }
              }}
              placeholder={t("nav.search")}
              aria-label={t("common.search")}
              class="flex-1 min-h-11 md:min-h-0 py-2.5 md:py-2 bg-transparent outline-none text-white placeholder-neutral-500 text-sm"
            />
            <Show when={searchQuery()}>
              <button
                type="button"
                onClick={() => {
                  clearSearch();
                  searchInputRef?.focus();
                }}
                aria-label={t("search.clear")}
                class="-mr-2 flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 md:-mr-1.5 md:min-h-0 md:min-w-0 md:p-1.5 text-neutral-400 transition-colors hover:bg-neutral-700/60 hover:text-white"
              >
                <CloseIcon />
              </button>
            </Show>
          </form>
          {/* Inward-first expectation: search starts within your own
              connections; other servers are an explicit opt-in in the people
              tab. */}
          <Show when={!searched()}>
            <p class="px-1 pt-2 text-xs text-neutral-500">
              {t("search.scopeHint")}
            </p>
          </Show>
        </div>

        {/* Search result tabs */}
        <Show when={searched()}>
          <div
            class="flex border-t border-neutral-800"
            role="tablist"
            aria-label={t("nav.search")}
            onKeyDown={(e) => {
              const list = tabs();
              const cur = list.findIndex((tb) => tb.key === searchTab());
              handleTablistKeydown(e, list.length, cur < 0 ? 0 : cur, (i) =>
                selectSearchTab(list[i].key),
              );
            }}
          >
            <For each={tabs()}>
              {({ key, label, count }) => (
                <button
                  role="tab"
                  aria-selected={searchTab() === key}
                  tabindex={searchTab() === key ? 0 : -1}
                  onClick={() => selectSearchTab(key)}
                  class={`flex-1 py-3 text-center text-sm font-medium relative ${
                    searchTab() === key ? "text-white" : "text-neutral-500"
                  }`}
                >
                  {label} ({count})
                  <Show when={searchTab() === key}>
                    <div class="absolute bottom-0 left-1/2 -translate-x-1/2 w-12 h-1 bg-accent rounded-full" />
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
      </header>

      <div class="flex-1 overflow-y-auto">
        <Show
          when={!searchError()}
          fallback={
            <InlineErrorRetry
              message={searchError()!}
              retryLabel={t("common.retry")}
              onRetry={() => performSearch(lastQuery())}
            />
          }
        >
          <Show when={!searching()} fallback={<PostSkeleton count={5} />}>
            <Show
              when={searched()}
              fallback={
                /* Default discovery surface (not searching): communities to
                   join, then trending hashtags. */
                <div>
                  {/* Communities Discover — non-member communities with one-tap
                      join. Joining an open community lands you in it as a new
                      ScopeBar pill. */}
                  <div class="px-4 pt-4 pb-2">
                    <h2 class="text-lg font-bold text-white">
                      {t("discover.title")}
                    </h2>
                    <p class="text-sm text-neutral-500 mt-0.5">
                      {t("discover.subtitle")}
                    </p>
                  </div>
                  <For each={missingJoinOriginals()}>
                    {(original) => (
                      <div
                        role="status"
                        class="mx-4 my-2 rounded-lg border border-neutral-700 p-3 text-sm text-neutral-300"
                      >
                        <p>
                          {language() === "ja"
                            ? "一覧に表示されていない元の参加操作"
                            : "Original join not shown in the list"}
                        </p>
                        <p class="break-all font-medium text-white">
                          {original.label} ({original.name})
                        </p>
                        <p class="break-all text-xs text-neutral-400">
                          {original.id}
                        </p>
                        <p>
                          {original.status === "in-flight"
                            ? language() === "ja"
                              ? "参加処理中・再送不可"
                              : "Join in progress; retry unavailable"
                            : original.status === "pending"
                              ? language() === "ja"
                                ? "申請を受け付けました。現在の状態は未確認です。"
                                : "Request accepted; current status unverified."
                              : language() === "ja"
                                ? "結果未確認・再送不可"
                                : "Unconfirmed; retry unavailable"}
                        </p>
                        <Show when={joinReceipt(original.id)}>
                          {(receipt) => (
                            <button
                              type="button"
                              aria-label={originalJoinReadAria(receipt())}
                              disabled={
                                instancesLoading() ||
                                originalJoinReadBusy(receipt())
                              }
                              onClick={() =>
                                void checkOriginalJoinStatus(receipt())
                              }
                              class="w-fit shrink-0 rounded-full border border-neutral-700 px-4 py-1.5 text-sm font-medium text-neutral-300"
                            >
                              {originalJoinReadText(receipt())}
                            </button>
                          )}
                        </Show>
                      </div>
                    )}
                  </For>
                  <Show
                    when={discoverCommunities().length > 0}
                    fallback={
                      <div class="px-4 pb-4">
                        <Show
                          when={!communitiesError()}
                          fallback={
                            <InlineErrorRetry
                              message={communitiesError()!}
                              retryLabel={t("common.retry")}
                              onRetry={refreshDiscoverCommunities}
                            />
                          }
                        >
                          <Show when={missingJoinOriginals().length === 0}>
                            <EmptyState
                              icon={<SearchEmptyIcon />}
                              title={t("discover.empty")}
                              hint={t("discover.emptyHint")}
                            />
                          </Show>
                        </Show>
                      </div>
                    }
                  >
                    <For each={discoverCommunities()}>
                      {(community) => (
                        /* The row link and the join button are SIBLINGS — a
                           <button> nested inside an <A> is invalid interactive
                           nesting and breaks SR/keyboard focus order. */
                        <div class="flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors">
                          <A
                            href={`/groups/${community.name}`}
                            class="flex min-w-0 flex-1 items-center gap-3"
                          >
                            <div class="w-12 h-12 rounded-full bg-neutral-800 flex items-center justify-center overflow-hidden shrink-0">
                              <Show
                                when={community.icon_url}
                                fallback={
                                  <span class="text-lg font-medium text-white">
                                    {(community.display_name || community.name)
                                      .charAt(0)
                                      .toUpperCase()}
                                  </span>
                                }
                              >
                                <img
                                  src={community.icon_url ?? undefined}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  class="w-full h-full object-cover"
                                />
                              </Show>
                            </div>
                            <div class="flex-1 min-w-0">
                              <div class="font-bold text-white truncate">
                                {community.display_name || community.name}
                              </div>
                              <Show when={community.summary}>
                                <div class="text-sm text-neutral-400 truncate mt-0.5">
                                  {community.summary}
                                </div>
                              </Show>
                              <div class="text-xs text-neutral-500 mt-0.5">
                                {t("community.members").replace(
                                  "{count}",
                                  String(community.member_count ?? 0),
                                )}
                              </div>
                            </div>
                          </A>
                          <Show
                            when={
                              !hasOtherJoinWithName(
                                community.ap_id,
                                community.name,
                              )
                            }
                            fallback={
                              <span class="max-w-40 text-right text-xs text-neutral-400">
                                {language() === "ja"
                                  ? "同名の元の参加操作が残っているため再送できません。"
                                  : "An earlier join with this name prevents a resend."}
                              </span>
                            }
                          >
                            <Show
                              when={joinReceipt(community.ap_id)}
                              fallback={
                                <Show
                                  when={community.join_status === "pending"}
                                  fallback={
                                    <button
                                      type="button"
                                      onClick={(e) => handleJoin(community, e)}
                                      disabled={
                                        instancesLoading() ||
                                        isJoinPending(community.ap_id)
                                      }
                                      class="min-h-11 md:min-h-0 px-4 py-1.5 bg-accent text-white font-medium rounded-full transition-colors text-sm shrink-0 disabled:opacity-50"
                                    >
                                      {isJoinPending(community.ap_id)
                                        ? t("discover.joining")
                                        : t("discover.join")}
                                    </button>
                                  }
                                >
                                  <span class="px-4 py-1.5 border border-neutral-700 text-neutral-400 font-medium rounded-full text-sm shrink-0">
                                    {t("groups.pending")}
                                  </span>
                                </Show>
                              }
                            >
                              {(receipt) => (
                                <div class="flex flex-col items-end gap-1 shrink-0">
                                  <Show
                                    when={receipt().status === "unconfirmed"}
                                  >
                                    <span class="text-xs text-neutral-400 text-right">
                                      {language() === "ja"
                                        ? "結果未確認・再送不可"
                                        : "Unconfirmed; retry unavailable"}
                                    </span>
                                  </Show>
                                  <Show when={receipt().status === "pending"}>
                                    <span class="max-w-40 text-xs text-neutral-400 text-right">
                                      {language() === "ja"
                                        ? "申請を受け付けました。現在の状態は未確認です。"
                                        : "Request accepted; current status unverified."}
                                    </span>
                                  </Show>
                                  <Show when={receipt().status === "joined"}>
                                    <span class="max-w-40 text-xs text-neutral-400 text-right">
                                      {language() === "ja"
                                        ? "前回の参加は受け付けました。現在の状態は未確認です。"
                                        : "Previous join was accepted; current status unverified."}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={
                                        instancesLoading() ||
                                        isJoinPending(community.ap_id)
                                      }
                                      onClick={(e) => handleJoin(community, e)}
                                      class="min-h-11 md:min-h-0 rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                                    >
                                      {language() === "ja"
                                        ? "もう一度参加"
                                        : "Join again"}
                                    </button>
                                  </Show>
                                  <button
                                    type="button"
                                    aria-label={originalJoinReadAria(receipt())}
                                    disabled={
                                      instancesLoading() ||
                                      originalJoinReadBusy(receipt())
                                    }
                                    onClick={() =>
                                      void checkOriginalJoinStatus(receipt())
                                    }
                                    class="w-fit shrink-0 rounded-full border border-neutral-700 px-4 py-1.5 text-sm font-medium text-neutral-300"
                                  >
                                    {originalJoinReadText(receipt())}
                                  </button>
                                </div>
                              )}
                            </Show>
                          </Show>
                        </div>
                      )}
                    </For>
                  </Show>

                  {/* Trending hashtags when not searching */}
                  <div class="px-4 py-4">
                    <h2 class="text-lg font-bold text-white mb-4">
                      {t("search.trending")}
                    </h2>
                    <Show
                      when={trendingHashtags().length > 0}
                      fallback={
                        <Show
                          when={!trendingError()}
                          fallback={
                            <InlineErrorRetry
                              message={trendingError()!}
                              retryLabel={t("common.retry")}
                              onRetry={refreshTrendingHashtags}
                            />
                          }
                        >
                          <EmptyState
                            icon={<SearchEmptyIcon />}
                            title={t("search.empty")}
                            hint={t("search.emptyHint")}
                          />
                        </Show>
                      }
                    >
                      <div class="space-y-3">
                        <For each={trendingHashtags()}>
                          {({ tag, count }) => (
                            <button
                              onClick={() => {
                                // Explicit posts-tab intent: keep it pinned even
                                // if the search comes back empty.
                                submitSearch(`#${tag}`, "posts");
                              }}
                              class="block w-full text-left px-3 py-2.5 rounded-lg hover:bg-neutral-800/60 transition-colors"
                            >
                              <div class="font-medium text-white">#{tag}</div>
                              <div class="text-xs text-neutral-500 mt-0.5">
                                {t("search.postCount").replace(
                                  "{count}",
                                  String(count),
                                )}
                              </div>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </div>
              }
            >
              {/* Users tab */}
              <Show when={searchTab() === "users"}>
                {/* Inward-first affordance: results above are from your own
                    instance / connections. Reaching out to other servers is an
                    explicit secondary toggle, not the default. */}
                <div class="border-b border-neutral-800 px-4 py-3">
                  <button
                    type="button"
                    onClick={toggleIncludeRemote}
                    aria-pressed={includeRemote()}
                    class="flex w-full items-center justify-between gap-3 text-left"
                  >
                    <div class="min-w-0">
                      <div class="text-sm font-medium text-white">
                        {t("search.searchOtherServers")}
                      </div>
                      <div class="text-xs text-neutral-500">
                        {t("search.searchOtherServersHint")}
                      </div>
                    </div>
                    <span
                      class={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        includeRemote() ? "bg-accent" : "bg-neutral-700"
                      }`}
                    >
                      <span
                        class={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                          includeRemote() ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </span>
                  </button>
                  <Show when={includeRemote() && !lastQueryIsRemoteHandle()}>
                    <p class="mt-2 text-xs text-neutral-500">
                      {t("search.remoteFormatHint")}
                    </p>
                  </Show>
                  <Show when={searchingRemote()}>
                    <p class="mt-2 text-xs text-neutral-400">
                      {t("search.searchingRemote")}
                    </p>
                  </Show>
                </div>
                <Show when={searchUsersResult().length > 0}>
                  <div class="flex items-center justify-end gap-2 px-4 py-2 border-b border-neutral-800">
                    <label for="users-sort" class="text-xs text-neutral-500">
                      {t("search.sortLabel")}
                    </label>
                    <select
                      id="users-sort"
                      value={usersSort()}
                      onChange={(e) => changeUsersSort(e.currentTarget.value)}
                      class="min-h-11 md:min-h-0 bg-neutral-800 text-neutral-200 text-xs rounded-md px-2.5 py-2 md:px-2 md:py-1 border border-neutral-700 focus:outline-none focus:border-accent"
                    >
                      <For each={USER_SORTS}>
                        {(s) => <option value={s}>{sortLabel(s)}</option>}
                      </For>
                    </select>
                  </div>
                </Show>
                <Show
                  when={searchUsersResult().length > 0}
                  fallback={
                    <Show
                      when={showRemoteHandlePrompt()}
                      fallback={
                        <EmptyState
                          icon={<SearchEmptyIcon />}
                          title={t("search.noResults")}
                          hint={t("search.noResultsHint")}
                        />
                      }
                    >
                      {/* Handle-shaped query with no local hit: offer the
                          remote lookup inline instead of a dead-end empty pane. */}
                      <div class="px-4 py-8 text-center">
                        <div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-800 text-neutral-400">
                          <SearchEmptyIcon />
                        </div>
                        <p class="text-sm font-medium text-white">
                          {t("search.remoteHandlePromptTitle")}
                        </p>
                        <p class="mt-1 text-xs text-neutral-500">
                          {t("search.remoteHandlePromptHint").replace(
                            "{handle}",
                            lastQuery(),
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={acceptRemoteHandlePrompt}
                          class="mt-4 inline-flex min-h-11 md:min-h-0 items-center rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-white transition-colors"
                        >
                          {t("search.searchOtherServers")}
                        </button>
                      </div>
                    </Show>
                  }
                >
                  <For each={searchUsersResult()}>
                    {(user) => (
                      <div class="flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors">
                        <A href={`/profile/${encodeURIComponent(user.ap_id)}`}>
                          <UserAvatar
                            avatarUrl={user.icon_url}
                            name={user.name || user.preferred_username}
                            size={48}
                          />
                        </A>
                        <div class="flex-1 min-w-0">
                          <A
                            href={`/profile/${encodeURIComponent(user.ap_id)}`}
                            class="hover:underline"
                          >
                            <div class="font-bold text-white truncate">
                              {user.name || user.preferred_username}
                            </div>
                          </A>
                          <div class="text-neutral-500 truncate">
                            @{user.username}
                          </div>
                          <Show when={user.summary}>
                            <div class="text-sm text-neutral-400 truncate mt-1">
                              {user.summary}
                            </div>
                          </Show>
                        </div>
                        <Show
                          when={
                            user.ap_id !== actor.ap_id &&
                            (!isFollowing(user.ap_id) ||
                              isFollowPending(user.ap_id)) &&
                            (!needsFollowConfirmation(user.ap_id) ||
                              isFollowPending(user.ap_id))
                          }
                        >
                          <button
                            onClick={(e) => handleFollow(user, e)}
                            disabled={
                              isFollowInFlight(user.ap_id) ||
                              instancesLoading() ||
                              isFollowPending(user.ap_id)
                            }
                            class="px-4 py-1.5 bg-white text-black font-medium rounded-full hover:bg-neutral-200 transition-colors text-sm shrink-0 disabled:opacity-50"
                          >
                            {isFollowPending(user.ap_id)
                              ? t("profile.followRequested")
                              : t("profile.follow")}
                          </button>
                        </Show>
                        <Show
                          when={
                            needsFollowConfirmation(user.ap_id) &&
                            !isFollowing(user.ap_id) &&
                            !isFollowPending(user.ap_id)
                          }
                        >
                          <A
                            href={`/profile/${encodeURIComponent(user.ap_id)}`}
                            class="px-4 py-1.5 border border-neutral-700 text-neutral-300 rounded-full text-sm shrink-0"
                          >
                            {language() === "ja"
                              ? "状態を確認"
                              : "Check status"}
                          </A>
                        </Show>
                        <Show
                          when={
                            isFollowing(user.ap_id) &&
                            !isFollowPending(user.ap_id)
                          }
                        >
                          <span class="px-4 py-1.5 border border-neutral-700 text-neutral-400 font-medium rounded-full text-sm shrink-0">
                            {t("profile.following")}
                          </span>
                        </Show>
                      </div>
                    )}
                  </For>
                  <Show when={usersHasMore()}>
                    <div class="flex justify-center py-4">
                      <button
                        onClick={loadMoreUsers}
                        disabled={loadingMore()}
                        class="rounded-full bg-neutral-800 px-4 py-1.5 text-sm text-neutral-300 hover:bg-neutral-700 transition-colors disabled:opacity-50"
                      >
                        {loadingMore()
                          ? t("common.loading")
                          : t("common.loadMore")}
                      </button>
                    </div>
                  </Show>
                </Show>
              </Show>

              {/* Posts tab */}
              <Show when={searchTab() === "posts"}>
                <Show when={searchPostsResult().length > 0}>
                  <div class="flex items-center justify-end gap-2 px-4 py-2 border-b border-neutral-800">
                    <label for="posts-sort" class="text-xs text-neutral-500">
                      {t("search.sortLabel")}
                    </label>
                    <select
                      id="posts-sort"
                      value={postsSort()}
                      onChange={(e) => changePostsSort(e.currentTarget.value)}
                      class="min-h-11 md:min-h-0 bg-neutral-800 text-neutral-200 text-xs rounded-md px-2.5 py-2 md:px-2 md:py-1 border border-neutral-700 focus:outline-none focus:border-accent"
                    >
                      <For each={POST_SORTS}>
                        {(s) => <option value={s}>{sortLabel(s)}</option>}
                      </For>
                    </select>
                  </div>
                </Show>
                <Show
                  when={searchPostsResult().length > 0}
                  fallback={
                    <EmptyState
                      icon={<SearchEmptyIcon />}
                      title={t("search.noResults")}
                      hint={t("search.noResultsHint")}
                    />
                  }
                >
                  <For each={searchPostsResult()}>
                    {(post) => (
                      <article class="border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors">
                        <div class="flex gap-3 px-4 py-3">
                          <A
                            href={`/profile/${encodeURIComponent(
                              post.author.ap_id,
                            )}`}
                          >
                            <UserAvatar
                              avatarUrl={post.author.icon_url}
                              name={
                                post.author.name ||
                                post.author.preferred_username
                              }
                              size={48}
                            />
                          </A>
                          <div class="flex-1 min-w-0">
                            <div class="flex min-w-0 items-baseline gap-2">
                              <A
                                href={`/profile/${encodeURIComponent(
                                  post.author.ap_id,
                                )}`}
                                class="font-bold text-white truncate hover:underline"
                              >
                                {post.author.name ||
                                  post.author.preferred_username}
                              </A>
                              <span class="text-neutral-500 truncate">
                                @{post.author.username}
                              </span>
                              <span class="text-neutral-500 shrink-0">·</span>
                              <span class="text-neutral-500 text-sm shrink-0 whitespace-nowrap">
                                {formatRelativeTime(post.published, {
                                  locale: language(),
                                })}
                              </span>
                              <PostVisibilityIndicator
                                visibility={post.visibility}
                              />
                            </div>
                            <A
                              href={`/post/${encodeURIComponent(post.ap_id)}`}
                              class="block"
                            >
                              <PostContent
                                content={post.content}
                                summary={post.summary}
                                class="text-[15px] text-neutral-200 mt-1"
                              />
                            </A>
                            <Show
                              when={
                                post.attachments && post.attachments.length > 0
                              }
                            >
                              <AttachmentGrid
                                attachments={post.attachments}
                                onOpen={(idx, e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  lightbox.open(post.attachments, idx);
                                }}
                              />
                            </Show>
                            <div class="flex items-center gap-3 md:gap-6 mt-3">
                              <button
                                onClick={() => handleLike(post)}
                                disabled={
                                  isLikePending(post.ap_id) ||
                                  instancesLoading()
                                }
                                aria-busy={
                                  isLikePending(post.ap_id) ||
                                  instancesLoading()
                                }
                                aria-label={
                                  post.liked
                                    ? t("posts.unlike")
                                    : t("posts.like")
                                }
                                aria-pressed={post.liked}
                                class={`-my-2.5 -mx-1.5 flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-2.5 py-2.5 md:-m-2 md:min-h-0 md:min-w-0 md:gap-2 md:p-2 transition-colors ${
                                  post.liked
                                    ? "text-pink-500"
                                    : "text-neutral-500 hover:text-pink-500"
                                }`}
                              >
                                <HeartIcon filled={post.liked || false} />
                                <Show
                                  when={
                                    isLikePending(post.ap_id) ||
                                    instancesLoading()
                                  }
                                >
                                  <span class="text-xs">
                                    {isLikePending(post.ap_id)
                                      ? language() === "ja"
                                        ? "処理中"
                                        : "Updating…"
                                      : language() === "ja"
                                        ? "接続先を確認中"
                                        : "Checking connection…"}
                                  </span>
                                </Show>
                                <Show
                                  when={
                                    post.author.ap_id === actor.ap_id &&
                                    post.like_count > 0
                                  }
                                >
                                  <span class="text-sm">{post.like_count}</span>
                                </Show>
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    )}
                  </For>
                  <Show when={postsHasMore()}>
                    <div class="flex justify-center py-4">
                      <button
                        onClick={loadMorePosts}
                        disabled={loadingMore()}
                        class="rounded-full bg-neutral-800 px-4 py-1.5 text-sm text-neutral-300 hover:bg-neutral-700 transition-colors disabled:opacity-50"
                      >
                        {loadingMore()
                          ? t("common.loading")
                          : t("common.loadMore")}
                      </button>
                    </div>
                  </Show>
                </Show>
              </Show>

              {/* Communities tab */}
              <Show when={searchTab() === "communities"}>
                <Show
                  when={filteredCommunities().length > 0}
                  fallback={
                    <EmptyState
                      icon={<SearchEmptyIcon />}
                      title={t("search.noResults")}
                      hint={t("search.noResultsHint")}
                    />
                  }
                >
                  <For each={filteredCommunities()}>
                    {(community) => (
                      <A
                        href={`/groups/${community.name}`}
                        class="flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors"
                      >
                        <div class="w-12 h-12 rounded-full bg-neutral-800 flex items-center justify-center overflow-hidden shrink-0">
                          <Show
                            when={community.icon_url}
                            fallback={
                              <span class="text-lg font-medium text-white">
                                {(community.display_name || community.name)
                                  .charAt(0)
                                  .toUpperCase()}
                              </span>
                            }
                          >
                            <img
                              src={community.icon_url ?? undefined}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              class="w-full h-full object-cover"
                            />
                          </Show>
                        </div>
                        <div class="flex-1 min-w-0">
                          <div class="font-bold text-white truncate">
                            {community.display_name || community.name}
                          </div>
                          <Show when={community.summary}>
                            <div class="text-sm text-neutral-400 truncate mt-0.5">
                              {community.summary}
                            </div>
                          </Show>
                          <div class="text-xs text-neutral-500 mt-0.5">
                            {t("community.members").replace(
                              "{count}",
                              String(community.member_count ?? 0),
                            )}
                          </div>
                        </div>
                      </A>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
      <Show when={lightbox.isOpen()}>
        <MediaLightbox
          attachments={lightbox.attachments()}
          index={lightbox.index()}
          onClose={lightbox.close}
        />
      </Show>
    </div>
  );
}

export default SearchPage;
