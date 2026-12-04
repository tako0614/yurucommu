import { atom } from "jotai/vanilla";
import { instancesLoadingAtom, logoutBusyAtom } from "../atoms/auth.ts";
import { captureConnectionEndpoints } from "../lib/connection-endpoints.ts";
import { settleSearchWhenReady } from "./searchSettlement.ts";
import { searchIdentity, type SearchIdentityStore } from "./searchIdentity.ts";

// These locks only prevent a duplicate local send while the original request
// is pending. They are scoped to the Provider and do not represent a receipt.
export type SearchLikeStore = SearchIdentityStore;
export const pendingSearchLikesAtom = atom<ReadonlyMap<string, symbol>>(
  new Map(),
);
export const pendingSearchFollowsAtom = atom<ReadonlyMap<string, symbol>>(
  new Map(),
);
type SearchFollowReceiptState = {
  scope: symbol;
  sameScope: () => boolean;
  targets: ReadonlySet<string>;
};
export const searchFollowReceiptsAtom = atom<SearchFollowReceiptState | null>(
  null,
);
export const searchLikeActorIdAtom = searchIdentity.actorIdAtom;
export const searchLikeScopeAtom = searchIdentity.scopeAtom;
const searchLikeSubscriptions = new WeakMap<SearchLikeStore, () => void>();

function trackSearchLikeScope(store: SearchLikeStore) {
  if (searchLikeSubscriptions.has(store)) return;
  // Keep the derived scope live through route unmounts, including A → B → A.
  searchLikeSubscriptions.set(
    store,
    store.sub(searchLikeScopeAtom, () => {
      const receipts = store.get(searchFollowReceiptsAtom);
      if (receipts && receipts.scope !== store.get(searchLikeScopeAtom))
        store.set(searchFollowReceiptsAtom, null);
      stopSearchLikeTrackingIfIdle(store);
    }),
  );
}

function stopSearchLikeTrackingIfIdle(store: SearchLikeStore) {
  if (
    store.get(pendingSearchLikesAtom).size ||
    store.get(pendingSearchFollowsAtom).size ||
    store.get(searchFollowReceiptsAtom)?.targets.size
  )
    return;
  const stop = searchLikeSubscriptions.get(store);
  searchLikeSubscriptions.delete(store);
  stop?.();
}

export function searchLikeKey(store: SearchLikeStore, id: string) {
  return searchIdentity.keyForTarget(store, id);
}

export function beginSearchLike(
  store: SearchLikeStore,
  id: string,
  kind: "like" | "follow" = "like",
) {
  if (
    !store.get(searchLikeActorIdAtom) ||
    store.get(logoutBusyAtom) ||
    store.get(instancesLoadingAtom)
  )
    return null;
  const key = searchLikeKey(store, id);
  const pendingAtom =
    kind === "like" ? pendingSearchLikesAtom : pendingSearchFollowsAtom;
  if (store.get(pendingAtom).has(key)) return null;
  trackSearchLikeScope(store);
  try {
    const scope = store.get(searchLikeScopeAtom);
    const sameConnection = captureConnectionEndpoints(() => [
      kind === "like"
        ? `/api/posts/${encodeURIComponent(id)}/like`
        : "/api/follow",
    ]);
    const sameScope = () => {
      try {
        return (
          !store.get(logoutBusyAtom) &&
          store.get(searchLikeScopeAtom) === scope &&
          sameConnection()
        );
      } catch {
        return false;
      }
    };
    const token = Symbol();
    store.set(pendingAtom, (pending) => new Map(pending).set(key, token));
    return { key, token, sameScope, kind, scope };
  } catch {
    stopSearchLikeTrackingIfIdle(store);
    return null;
  }
}

export function settleSearchLikeWhenReady(
  store: SearchLikeStore,
  sameScope: () => boolean,
  deliver: () => void,
): Promise<void> {
  return settleSearchWhenReady(store, searchLikeScopeAtom, sameScope, deliver);
}

export function endSearchLike(
  store: SearchLikeStore,
  attempt: { key: string; token: symbol; kind?: "like" | "follow" },
) {
  const pendingAtom =
    attempt.kind === "follow"
      ? pendingSearchFollowsAtom
      : pendingSearchLikesAtom;
  store.set(pendingAtom, (pending) => {
    if (pending.get(attempt.key) !== attempt.token) return pending;
    const next = new Map(pending);
    next.delete(attempt.key);
    return next;
  });
  stopSearchLikeTrackingIfIdle(store);
}

// An ACK from a page that has since unmounted is not a current follow status.
// Retain only a same-session reminder to check the original target before retry.
export function rememberSearchFollowReceipt(
  store: SearchLikeStore,
  attempt: { scope: symbol; sameScope: () => boolean },
  target: string,
) {
  const previous = store.get(searchFollowReceiptsAtom);
  const targets = new Set(previous?.sameScope() ? previous.targets : []);
  targets.add(target);
  store.set(searchFollowReceiptsAtom, {
    scope: attempt.scope,
    sameScope: attempt.sameScope,
    targets,
  });
}
