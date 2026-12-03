import { createSignal } from "solid-js";
import {
  fetchCommunities,
  getYurucommuApiTransport,
  type CommunityDetail,
} from "../lib/api.ts";
import { getAuthStrategy } from "../lib/plugin.ts";
import type { Translate } from "../i18n/state.ts";
import { instancesLoadingAtom, logoutBusyAtom } from "../atoms/auth.ts";
import {
  searchLikeActorIdAtom,
  searchLikeScopeAtom,
  type SearchLikeStore,
} from "./searchLikeFollowRegistry.ts";

interface SearchCommunityDiscoveryOptions {
  store: SearchLikeStore;
  isMounted: () => boolean;
  t: Translate;
}

/** Owns the scoped discovery list and its read/acknowledgement ordering. */
export function useSearchCommunityDiscovery({
  store,
  isMounted,
  t,
}: SearchCommunityDiscoveryOptions) {
  const [communities, setCommunities] = createSignal<CommunityDetail[]>([]);
  const [communitiesError, setCommunitiesError] = createSignal<string | null>(
    null,
  );
  let discoverReadGen = 0;
  let previousScope: symbol | undefined;
  let previousLoading = false;

  const invalidateDiscoverRead = () => {
    discoverReadGen++;
  };

  const applyJoinAcknowledgement = (
    originalRow: CommunityDetail,
    status: "joined" | "pending",
    prepareScopeRefresh?: () => void,
  ): boolean => {
    // Retire earlier discovery reads even if the original row is gone. The
    // action reserves its scope refresh before we inspect the current rows.
    invalidateDiscoverRead();
    prepareScopeRefresh?.();
    if (!isMounted() || !communities().includes(originalRow)) return false;

    setCommunities((previous) =>
      previous.map((item) =>
        item !== originalRow
          ? item
          : status === "joined"
            ? {
                ...item,
                is_member: true,
                member_role: "member",
                join_status: null,
                member_count: item.member_count + 1,
              }
            : { ...item, join_status: "pending" },
      ),
    );
    return true;
  };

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
      if (isMounted() && gen === discoverReadGen)
        setCommunitiesError(t("common.loadFailed"));
      return;
    }
    const current = () => {
      try {
        return (
          isMounted() &&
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

  const updateDiscoveryScope = (scope: symbol, loading: boolean) => {
    if (previousScope === undefined) {
      previousScope = scope;
      previousLoading = loading;
      return;
    }
    const changed = scope !== previousScope;
    const wasLoading = previousLoading;
    previousScope = scope;
    previousLoading = loading;
    if (changed || loading) invalidateDiscoverRead();
    if (changed) {
      setCommunities([]);
      setCommunitiesError(null);
    }
    if (!loading && (changed || wasLoading)) refreshDiscoverCommunities();
  };

  return {
    communities,
    communitiesError,
    applyJoinAcknowledgement,
    invalidateDiscoverRead,
    updateDiscoveryScope,
    refreshDiscoverCommunities,
  };
}
