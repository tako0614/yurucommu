import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  type Accessor,
} from "solid-js";
import { EmptyState } from "../components/EmptyState.tsx";
import { InlineErrorRetry } from "../components/InlineErrorRetry.tsx";
import { fetchTrendingHashtags, type CommunityDetail } from "../lib/api.ts";
import { createSearchCommunityDiscoverySection } from "./createSearchCommunityDiscoverySection.tsx";

type SearchLandingOptions = Parameters<
  typeof createSearchCommunityDiscoverySection
>[0] & {
  searchScope: Accessor<symbol>;
  scopeCommunities: Accessor<readonly CommunityDetail[]>;
  loadFollowing: () => void;
  selectHashtag: (tag: string) => void;
};

export function createSearchLanding({
  searchScope,
  scopeCommunities,
  loadFollowing,
  selectHashtag,
  ...discoveryOptions
}: SearchLandingOptions) {
  const { t, instancesLoading, emptyIcon: EmptyIcon } = discoveryOptions;
  const {
    Panel: DiscoveryPanel,
    communities,
    refreshDiscoverCommunities,
    updateDiscoveryScope,
  } = createSearchCommunityDiscoverySection(discoveryOptions);
  const [trendingHashtags, setTrendingHashtags] = createSignal<
    { tag: string; count: number }[]
  >([]);
  const [trendingError, setTrendingError] = createSignal<string | null>(null);

  createEffect(() => updateDiscoveryScope(searchScope(), instancesLoading()));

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

  const Landing = () => (
    <div>
      <DiscoveryPanel />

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
                icon={<EmptyIcon />}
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
                  onClick={() => selectHashtag(tag)}
                  class="block w-full text-left px-3 py-2.5 rounded-lg hover:bg-neutral-800/60 transition-colors"
                >
                  <div class="font-medium text-white">#{tag}</div>
                  <div class="text-xs text-neutral-500 mt-0.5">
                    {t("search.postCount").replace("{count}", String(count))}
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );

  return { Landing, communities };
}
