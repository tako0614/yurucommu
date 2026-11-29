import { atom } from "jotai/vanilla";
import type { useStore } from "solid-jotai";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  instancesLoadingAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import { getYurucommuApiTransport } from "../lib/api.ts";
import { getAuthStrategy } from "../lib/plugin.ts";

// These locks only prevent a duplicate local send while the original request
// is pending. They are scoped to the Provider and do not represent a receipt.
export type SearchLikeStore = ReturnType<typeof useStore>;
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
export const searchLikeActorIdAtom = atom(
  (get) => get(actorAtom)?.ap_id ?? null,
);
const searchLikeHostedUserIdAtom = atom(
  (get) => get(hostedUserAtom)?.id ?? null,
);
export const searchLikeScopeAtom = atom((get) => {
  get(searchLikeActorIdAtom);
  get(searchLikeHostedUserIdAtom);
  get(selectedInstanceIdAtom);
  get(authSessionEpochAtom);
  return Symbol();
});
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
  return JSON.stringify([
    store.get(searchLikeActorIdAtom),
    store.get(selectedInstanceIdAtom),
    store.get(searchLikeHostedUserIdAtom),
    id,
  ]);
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
    const strategy = getAuthStrategy();
    const transport = getYurucommuApiTransport();
    const path =
      kind === "like"
        ? `/api/posts/${encodeURIComponent(id)}/like`
        : "/api/follow";
    const url = transport.resolveUrl(path);
    const sameScope = () => {
      try {
        return (
          !store.get(logoutBusyAtom) &&
          store.get(searchLikeScopeAtom) === scope &&
          getAuthStrategy() === strategy &&
          getYurucommuApiTransport() === transport &&
          transport.resolveUrl(path) === url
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

// A response can arrive during a connection check. Keep its original lock and
// outcome until the check finishes, or discard it if its identity scope changes.
export function settleSearchLikeWhenReady(
  store: SearchLikeStore,
  sameScope: () => boolean,
  deliver: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stops: (() => void)[] = [];
    let finished = false;
    const finish = () => {
      if (finished) return false;
      finished = true;
      for (const stop of stops) stop();
      return true;
    };
    const inspect = () => {
      if (finished) return;
      if (!sameScope()) {
        if (finish()) resolve();
        return;
      }
      if (store.get(instancesLoadingAtom)) return;
      if (!finish()) return;
      try {
        deliver();
        resolve();
      } catch (error) {
        reject(error);
      }
    };
    try {
      if (store.get(instancesLoadingAtom)) {
        const subscribe = (stop: () => void) => {
          if (finished) stop();
          else stops.push(stop);
        };
        subscribe(store.sub(instancesLoadingAtom, inspect));
        subscribe(store.sub(searchLikeScopeAtom, inspect));
        subscribe(store.sub(logoutBusyAtom, inspect));
      }
      inspect();
    } catch (error) {
      if (finish()) reject(error);
    }
  });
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
