import { createSignal } from "solid-js";
import {
  fetchCommunities,
  getYurucommuApiTransport,
  type CommunityDetail,
} from "../lib/api.ts";
import { getAuthStrategy } from "../lib/plugin.ts";
import type { Translate } from "../atoms/i18n.ts";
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

/** Owns the scoped discovery list read and its identity/transport fence. */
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

  const invalidateDiscoverRead = () => {
    discoverReadGen++;
  };

  const clearDiscoverCommunities = () => {
    setCommunities([]);
    setCommunitiesError(null);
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

  return {
    communities,
    setCommunities,
    communitiesError,
    invalidateDiscoverRead,
    clearDiscoverCommunities,
    refreshDiscoverCommunities,
  };
}
