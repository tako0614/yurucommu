import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
  type Accessor,
} from "solid-js";
import { useSearchParams } from "@solidjs/router";
import type { Translate } from "../i18n/state.ts";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import {
  type CommunityDetail,
  searchActors,
  searchHashtag,
  searchPosts,
  searchRemote,
} from "../lib/api.ts";
import type { Actor, Post } from "../types/index.ts";

const REMOTE_ACTOR_QUERY_PATTERN = /^@?[^@\s]+@[^@\s]+$/;
export type SearchTab = "users" | "posts" | "communities";
const SEARCH_PAGE_SIZE = 20;

function requestPostPage(query: string, sort: string, offset: number) {
  const options = { sort, offset, limit: SEARCH_PAGE_SIZE };
  // The hashtag endpoint matches a whole tag instead of a body substring.
  return query.startsWith("#")
    ? searchHashtag(query.slice(1), options)
    : searchPosts(query, options);
}

function getSingleSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function getSearchTab(
  value: string | string[] | undefined,
): SearchTab | undefined {
  const tab = getSingleSearchParam(value);
  return tab === "users" || tab === "posts" || tab === "communities"
    ? tab
    : undefined;
}

type SearchResultsOptions = {
  communities: Accessor<CommunityDetail[]>;
  t: Translate;
  setToasts: ToastWriter;
};

// Owns the query and result lifetime. Discovery reads and social mutations
// remain with their separate owners.
export function createSearchResults({
  communities,
  t,
  setToasts,
}: SearchResultsOptions) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchTab, setSearchTab] = createSignal<SearchTab>("users");
  const [searchUsersResult, setSearchUsersResult] = createSignal<Actor[]>([]);
  const [searchPostsResult, setSearchPostsResult] = createSignal<Post[]>([]);
  const [searching, setSearching] = createSignal(false);
  const [searched, setSearched] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
  const [lastQuery, setLastQuery] = createSignal("");
  // Sort + keyset-less offset pagination for the users / posts result tabs.
  // `usersOffset` / `postsOffset` track the INWARD fetch cursor only (remote
  // webfinger merges append separately and never advance the cursor).
  const [usersSort, setUsersSort] = createSignal("relevance");
  const [postsSort, setPostsSort] = createSignal("recent");
  const [usersOffset, setUsersOffset] = createSignal(0);
  const [postsOffset, setPostsOffset] = createSignal(0);
  const [usersHasMore, setUsersHasMore] = createSignal(false);
  const [postsHasMore, setPostsHasMore] = createSignal(false);
  const [loadingMore, setLoadingMore] = createSignal(false);
  // Inward-first: search stays inside the owner's own graph / in-scope data
  // (local actors, posts, joined communities) by default. Reaching out to
  // remote servers via webfinger is an explicit, secondary opt-in so a
  // personal instance does not silently fan out to the whole fediverse.
  const [includeRemote, setIncludeRemote] = createSignal(false);
  const [searchingRemote, setSearchingRemote] = createSignal(false);

  const [filteredCommunities, setFilteredCommunities] = createSignal<
    CommunityDetail[]
  >([]);
  // Whether the current query is a webfinger-style handle (@user@host). Remote
  // lookup only makes sense for these; the toggle is hidden otherwise.
  const lastQueryIsRemoteHandle = createMemo(() =>
    REMOTE_ACTOR_QUERY_PATTERN.test(lastQuery()),
  );

  // After a search resolves, if the active tab has no hits but another does,
  // jump to the first non-empty tab (in tab order) so the owner sees results
  // instead of an empty pane next to populated ones. If the active tab already
  // has hits — or everything is empty — leave the selection alone.
  const TAB_ORDER: SearchTab[] = ["users", "posts", "communities"];
  const autoSelectNonEmptyTab = (counts: Record<SearchTab, number>) => {
    if (counts[searchTab()] > 0) return;
    const firstWithHits = TAB_ORDER.find((tab) => counts[tab] > 0);
    if (firstWithHits) {
      setSearchTab(firstWithHits);
    }
  };

  // Generation guard shared by all search-result mutators: submitting "alice"
  // then "bob" must not let the slower "alice" response (or its remote merge)
  // overwrite "bob"; clearing must invalidate any in-flight search.
  let searchGen = 0;
  const capturePostPatch = (post: Post) => {
    const generation = searchGen;
    return (update: (row: Post) => Post): boolean => {
      if (generation !== searchGen || !searchPostsResult().includes(post)) {
        return false;
      }
      setSearchPostsResult((previous) =>
        previous.map((row) => (row === post ? update(row) : row)),
      );
      return true;
    };
  };
  onCleanup(() => searchGen++);

  const performSearch = async (query: string, suppressAutoSelect = false) => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;

    const gen = ++searchGen;
    setLoadingMore(false);
    setSearchingRemote(false);
    setSearching(true);
    setSearched(true);
    setSearchError(null);
    setLastQuery(trimmedQuery);
    try {
      // Inward-first: only the owner's own instance (local actors / posts /
      // joined communities). Remote servers are reached only when the owner
      // explicitly toggles "search other servers".
      const [usersRes, postsRes] = await Promise.all([
        searchActors(trimmedQuery, {
          sort: usersSort(),
          offset: 0,
          limit: SEARCH_PAGE_SIZE,
        }),
        requestPostPage(trimmedQuery, postsSort(), 0),
      ]);

      if (gen !== searchGen) return; // a newer search / clear superseded this

      setSearchUsersResult(usersRes.items);
      setSearchPostsResult(postsRes.items);
      setUsersOffset(usersRes.items.length);
      setPostsOffset(postsRes.items.length);
      setUsersHasMore(usersRes.hasMore);
      setPostsHasMore(postsRes.hasMore);

      // Client-side community filter
      const lowerQuery = trimmedQuery.toLowerCase();
      const matchedCommunities = communities().filter(
        (c) =>
          (c.display_name || c.name).toLowerCase().includes(lowerQuery) ||
          (c.summary || "").toLowerCase().includes(lowerQuery),
      );
      setFilteredCommunities(matchedCommunities);

      // If the active tab came back empty but another tab has hits, move the
      // owner to the first non-empty tab so a resolved search never lands on a
      // blank screen while results are sitting one tab over. Suppressed when the
      // caller has an explicit tab intent (e.g. tapping a trending hashtag pins
      // the posts tab) so it is never bounced off by an empty result.
      if (!suppressAutoSelect && !getSearchTab(searchParams.tab)) {
        autoSelectNonEmptyTab({
          users: usersRes.items.length,
          posts: postsRes.items.length,
          communities: matchedCommunities.length,
        });
      }
      // Keep the settled tab on this history entry. A later Back/reload must
      // not auto-select a different tab while its results are still loading.
      setSearchParams({ tab: searchTab() }, { replace: true, scroll: false });

      // If the owner has remote lookup enabled and the query is a handle,
      // fan out to other servers and merge the extra actors in.
      if (includeRemote() && REMOTE_ACTOR_QUERY_PATTERN.test(trimmedQuery)) {
        await runRemoteSearch(trimmedQuery);
      }
    } catch (e) {
      if (gen !== searchGen) return;
      console.error("Search failed:", e);
      setSearchError(t("common.loadFailed"));
    } finally {
      if (gen === searchGen) setSearching(false);
    }
  };

  // Secondary, opt-in remote (webfinger) lookup. Merges any remote actors not
  // already present into the users result without disturbing the inward set.
  const runRemoteSearch = async (query: string) => {
    if (searchingRemote()) return;
    const gen = searchGen; // augments the CURRENT result set; bail if superseded
    setSearchingRemote(true);
    try {
      const remoteUsersRes = await searchRemote(query);
      if (gen !== searchGen) return;
      setSearchUsersResult((prev) => {
        const merged = [...prev];
        for (const remoteUser of remoteUsersRes) {
          if (!merged.some((u) => u.ap_id === remoteUser.ap_id)) {
            merged.push(remoteUser);
          }
        }
        return merged;
      });
    } catch (e) {
      console.error("Remote search failed:", e);
      if (gen === searchGen) {
        pushToast(setToasts, t("search.remoteSearchFailed"), { kind: "error" });
      }
    } finally {
      if (gen === searchGen) setSearchingRemote(false);
    }
  };

  const loadMorePage = async <Result>(
    tab: "users" | "posts",
    hasMore: Accessor<boolean>,
    request: (query: string) => Promise<Result>,
    append: (result: Result) => void,
  ) => {
    if (loadingMore() || !hasMore()) return;
    const query = lastQuery();
    if (!query) return;
    const gen = searchGen;
    setLoadingMore(true);
    try {
      const res = await request(query);
      if (gen !== searchGen) return;
      append(res);
    } catch (e) {
      console.error(`Load more ${tab} failed:`, e);
      if (gen === searchGen) {
        pushToast(setToasts, t("common.error"), { kind: "error" });
      }
    } finally {
      if (gen === searchGen) setLoadingMore(false);
    }
  };

  // Advance each cursor by all inward rows returned, including rows that
  // already appear in the results or were merged by a remote lookup.
  const loadMoreUsers = () =>
    loadMorePage(
      "users",
      usersHasMore,
      (query) =>
        searchActors(query, {
          sort: usersSort(),
          offset: usersOffset(),
          limit: SEARCH_PAGE_SIZE,
        }),
      (res) => {
        setSearchUsersResult((prev) => {
          const seen = new Set(prev.map((u) => u.ap_id));
          return [...prev, ...res.items.filter((u) => !seen.has(u.ap_id))];
        });
        setUsersOffset((o) => o + res.items.length);
        setUsersHasMore(res.hasMore);
      },
    );

  const loadMorePosts = () =>
    loadMorePage(
      "posts",
      postsHasMore,
      (query) => requestPostPage(query, postsSort(), postsOffset()),
      (res) => {
        setSearchPostsResult((prev) => {
          const seen = new Set(prev.map((p) => p.ap_id));
          return [...prev, ...res.items.filter((p) => !seen.has(p.ap_id))];
        });
        setPostsOffset((o) => o + res.items.length);
        setPostsHasMore(res.hasMore);
      },
    );

  // Re-sort a SINGLE tab from the top, leaving the OTHER tab's loaded pages and
  // pagination cursor intact. performSearch re-fetches BOTH tabs from offset 0,
  // so routing a sort change through it silently collapsed the untouched tab
  // back to its first page (losing the user's loaded history on a tab they
  // didn't touch). These re-query only the affected tab.
  const resortUsers = async (query: string) => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;
    const gen = ++searchGen;
    setLoadingMore(false);
    setSearchingRemote(false);
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchActors(trimmedQuery, {
        sort: usersSort(),
        offset: 0,
        limit: SEARCH_PAGE_SIZE,
      });
      if (gen !== searchGen) return;
      setSearchUsersResult(res.items);
      setUsersOffset(res.items.length);
      setUsersHasMore(res.hasMore);
      if (includeRemote() && REMOTE_ACTOR_QUERY_PATTERN.test(trimmedQuery)) {
        await runRemoteSearch(trimmedQuery);
      }
    } catch (e) {
      if (gen !== searchGen) return;
      console.error("Re-sort users failed:", e);
      setSearchError(t("common.loadFailed"));
    } finally {
      if (gen === searchGen) setSearching(false);
    }
  };

  const resortPosts = async (query: string) => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;
    const gen = ++searchGen;
    setLoadingMore(false);
    setSearchingRemote(false);
    setSearching(true);
    setSearchError(null);
    try {
      const res = await requestPostPage(trimmedQuery, postsSort(), 0);
      if (gen !== searchGen) return;
      setSearchPostsResult(res.items);
      setPostsOffset(res.items.length);
      setPostsHasMore(res.hasMore);
    } catch (e) {
      if (gen !== searchGen) return;
      console.error("Re-sort posts failed:", e);
      setSearchError(t("common.loadFailed"));
    } finally {
      if (gen === searchGen) setSearching(false);
    }
  };

  // Change the sort for a tab and re-run ONLY that tab's search from the top.
  const changeUsersSort = (sort: string) => {
    if (sort === usersSort()) return;
    setUsersSort(sort);
    if (lastQuery()) void resortUsers(lastQuery());
  };
  const changePostsSort = (sort: string) => {
    if (sort === postsSort()) return;
    setPostsSort(sort);
    if (lastQuery()) void resortPosts(lastQuery());
  };

  // Toggle remote lookup. Turning it on for an already-run handle query runs
  // the remote fan-out immediately so the result updates without re-submitting.
  const toggleIncludeRemote = () => {
    const next = !includeRemote();
    setIncludeRemote(next);
    if (next && lastQueryIsRemoteHandle() && !searchingRemote()) {
      void runRemoteSearch(lastQuery());
    }
  };

  // A handle-shaped query (@user@domain) with no local hit and remote lookup
  // still off: the owner almost certainly meant a fediverse account, so offer
  // an inline "search other servers" prompt instead of a bare no-results pane.
  const showRemoteHandlePrompt = createMemo(
    () =>
      searchTab() === "users" &&
      lastQueryIsRemoteHandle() &&
      !includeRemote() &&
      searchUsersResult().length === 0,
  );

  // Acting on the inline prompt enables remote for the intent and immediately
  // fans out, so the toggle reflects the new state and results stream in.
  const acceptRemoteHandlePrompt = () => {
    setIncludeRemote(true);
    if (lastQueryIsRemoteHandle() && !searchingRemote()) {
      void runRemoteSearch(lastQuery());
    }
  };

  const resetSearch = () => {
    searchGen++; // invalidate any in-flight search/remote merge
    setSearchQuery("");
    setLastQuery("");
    setSearched(false);
    setSearching(false);
    setLoadingMore(false);
    setSearchError(null);
    setSearchUsersResult([]);
    setSearchPostsResult([]);
    setFilteredCommunities([]);
    setSearchingRemote(false);
  };

  // URL entries retain submitted intent, not keystrokes or result payloads.
  // Re-fetch on Back/Forward/reload and leave explicit tab choices in place.
  let routeQuery: string | undefined;
  createEffect(() => {
    const query = (getSingleSearchParam(searchParams.search) ?? "").trim();
    const tab = getSearchTab(searchParams.tab);
    untrack(() => {
      if (query !== routeQuery) {
        routeQuery = query;
        setSearchQuery(query);
        if (tab) setSearchTab(tab);
        if (query) void performSearch(query, !!tab);
        else resetSearch();
      } else if (tab) {
        setSearchTab(tab);
      }
    });
  });

  // Community discovery can finish after a restored query's post/user reads.
  createEffect(() => {
    const query = lastQuery().toLowerCase();
    setFilteredCommunities(
      query
        ? communities().filter(
            (c) =>
              (c.display_name || c.name).toLowerCase().includes(query) ||
              (c.summary || "").toLowerCase().includes(query),
          )
        : [],
    );
  });

  const clearSearch = () => {
    setSearchParams({ search: undefined, tab: undefined }, { scroll: false });
    resetSearch();
  };

  const submitSearch = (query: string, tab?: SearchTab) => {
    const trimmed = query.trim();
    if (!trimmed) return clearSearch();
    const repeat = routeQuery === trimmed;
    const nextTab =
      tab ?? (repeat ? getSearchTab(searchParams.tab) : undefined);
    if (nextTab) setSearchTab(nextTab);
    setSearchParams({ search: trimmed, tab: nextTab }, { scroll: false });
    // Re-submitting the same query is an explicit refresh; the route effect
    // only starts a new request when the query changes.
    if (repeat) void performSearch(trimmed, !!nextTab);
  };

  const selectSearchTab = (tab: SearchTab) => {
    setSearchTab(tab);
    setSearchParams({ tab }, { replace: true, scroll: false });
  };

  return {
    searchQuery,
    setSearchQuery,
    searchTab,
    searchUsersResult,
    setSearchUsersResult,
    searchPostsResult,
    capturePostPatch,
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
    currentSearchGeneration: () => searchGen,
  };
}
