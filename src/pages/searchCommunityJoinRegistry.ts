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

type SearchJoinStore = ReturnType<typeof useStore>;
export type SearchJoinTarget = { id: string; name: string; label: string };
type SearchJoinOriginal = SearchJoinTarget & {
  token: symbol;
  scope: symbol;
  sameScope: () => boolean;
};
export type SearchJoinReceipt = SearchJoinTarget & {
  scope: symbol;
  sameScope: () => boolean;
  status: "joined" | "pending" | "unconfirmed";
};
export type SearchJoinAttempt = {
  key: string;
  token: symbol;
  scope: symbol;
  sameScope: () => boolean;
  target: SearchJoinTarget;
};

// The Provider owns locks and reminders across route unmounts. A receipt is an
// original-target reminder, never proof of this viewer's current membership.
export const pendingSearchJoinsAtom = atom<ReadonlyMap<string, symbol>>(
  new Map(),
);
export const pendingSearchJoinOriginalsAtom = atom<
  ReadonlyMap<string, SearchJoinOriginal>
>(new Map());
export const searchJoinReceiptsAtom = atom<
  ReadonlyMap<string, SearchJoinReceipt>
>(new Map());
export const searchJoinScopeReadAtom = atom<symbol | null>(null);
const joinActorIdAtom = atom((get) => get(actorAtom)?.ap_id ?? null);
const joinHostedUserIdAtom = atom((get) => get(hostedUserAtom)?.id ?? null);
export const searchJoinScopeAtom = atom((get) => {
  get(joinActorIdAtom);
  get(joinHostedUserIdAtom);
  get(selectedInstanceIdAtom);
  get(authSessionEpochAtom);
  return Symbol();
});
const joinSubscriptions = new WeakMap<SearchJoinStore, () => void>();

function trackJoinScope(store: SearchJoinStore) {
  if (joinSubscriptions.has(store)) return;
  // Keep the derived scope live through route unmounts, including A → B → A.
  joinSubscriptions.set(
    store,
    store.sub(searchJoinScopeAtom, () => {
      const scope = store.get(searchJoinScopeAtom);
      const originals = store.get(pendingSearchJoinOriginalsAtom);
      const currentOriginals = new Map(
        [...originals].filter(([, original]) => original.scope === scope),
      );
      if (currentOriginals.size !== originals.size)
        store.set(pendingSearchJoinOriginalsAtom, currentOriginals);
      const receipts = store.get(searchJoinReceiptsAtom);
      const currentReceipts = new Map(
        [...receipts].filter(([, receipt]) => receipt.scope === scope),
      );
      if (currentReceipts.size !== receipts.size)
        store.set(searchJoinReceiptsAtom, currentReceipts);
      stopJoinTrackingIfIdle(store);
    }),
  );
}

function stopJoinTrackingIfIdle(store: SearchJoinStore) {
  if (
    store.get(pendingSearchJoinsAtom).size ||
    store.get(pendingSearchJoinOriginalsAtom).size ||
    store.get(searchJoinReceiptsAtom).size
  )
    return;
  const stop = joinSubscriptions.get(store);
  joinSubscriptions.delete(store);
  stop?.();
}

export function searchJoinKey(store: SearchJoinStore, id: string) {
  return JSON.stringify([
    store.get(joinActorIdAtom),
    store.get(selectedInstanceIdAtom),
    store.get(joinHostedUserIdAtom),
    id,
  ]);
}

export function beginSearchCommunityJoin(
  store: SearchJoinStore,
  target: SearchJoinTarget,
): SearchJoinAttempt | null {
  if (
    !store.get(joinActorIdAtom) ||
    store.get(logoutBusyAtom) ||
    store.get(instancesLoadingAtom) ||
    !target.name
  )
    return null;
  const key = searchJoinKey(store, target.id);
  if (store.get(pendingSearchJoinsAtom).has(key)) return null;
  const previous = store.get(searchJoinReceiptsAtom).get(key);
  if (previous?.sameScope() && previous.status !== "joined") return null;
  if (
    [...store.get(pendingSearchJoinOriginalsAtom).values()].some(
      (original) => original.name === target.name && original.sameScope(),
    ) ||
    [...store.get(searchJoinReceiptsAtom).values()].some(
      (receipt) =>
        receipt.name === target.name &&
        receipt.status !== "joined" &&
        receipt.sameScope(),
    )
  )
    return null;
  trackJoinScope(store);
  try {
    const scope = store.get(searchJoinScopeAtom);
    const strategy = getAuthStrategy();
    const transport = getYurucommuApiTransport();
    const path = `/api/communities/${encodeURIComponent(target.name)}/join`;
    const url = transport.resolveUrl(path);
    const sameScope = () => {
      try {
        return (
          !store.get(logoutBusyAtom) &&
          store.get(searchJoinScopeAtom) === scope &&
          getAuthStrategy() === strategy &&
          getYurucommuApiTransport() === transport &&
          transport.resolveUrl(path) === url
        );
      } catch {
        return false;
      }
    };
    const token = Symbol();
    store.set(pendingSearchJoinsAtom, (pending) =>
      new Map(pending).set(key, token),
    );
    store.set(pendingSearchJoinOriginalsAtom, (originals) =>
      new Map(originals).set(key, { ...target, token, scope, sameScope }),
    );
    // A joined acknowledgement is terminal. Replace it only after acquiring
    // the new in-flight lock for a deliberate join.
    if (previous?.sameScope() && previous.status === "joined")
      store.set(searchJoinReceiptsAtom, (receipts) => {
        if (receipts.get(key) !== previous) return receipts;
        const next = new Map(receipts);
        next.delete(key);
        return next;
      });
    return { key, token, scope, sameScope, target };
  } catch {
    stopJoinTrackingIfIdle(store);
    return null;
  }
}

export function endSearchCommunityJoin(
  store: SearchJoinStore,
  attempt: Pick<SearchJoinAttempt, "key" | "token">,
) {
  store.set(pendingSearchJoinsAtom, (pending) => {
    if (pending.get(attempt.key) !== attempt.token) return pending;
    const next = new Map(pending);
    next.delete(attempt.key);
    return next;
  });
  store.set(pendingSearchJoinOriginalsAtom, (originals) => {
    if (originals.get(attempt.key)?.token !== attempt.token) return originals;
    const next = new Map(originals);
    next.delete(attempt.key);
    return next;
  });
  stopJoinTrackingIfIdle(store);
}

export function rememberSearchJoinReceipt(
  store: SearchJoinStore,
  attempt: SearchJoinAttempt,
  name: string,
  status: SearchJoinReceipt["status"],
) {
  if (!attempt.sameScope() || attempt.target.name !== name) return;
  store.set(searchJoinReceiptsAtom, (receipts) =>
    new Map(receipts).set(attempt.key, {
      ...attempt.target,
      scope: attempt.scope,
      sameScope: attempt.sameScope,
      status,
    }),
  );
}

export function searchJoinReceipt(
  receipts: ReadonlyMap<string, SearchJoinReceipt>,
  key: string,
) {
  const receipt = receipts.get(key);
  return receipt?.sameScope() ? receipt : null;
}

export function missingSearchJoinOriginals(
  originals: ReadonlyMap<string, SearchJoinOriginal>,
  receipts: ReadonlyMap<string, SearchJoinReceipt>,
  presentIds: ReadonlySet<string>,
) {
  const missing = new Map<
    string,
    SearchJoinTarget & { status: "in-flight" | "pending" | "unconfirmed" }
  >();
  for (const [key, original] of originals) {
    if (!presentIds.has(original.id) && original.sameScope())
      missing.set(key, { ...original, status: "in-flight" });
  }
  for (const [key, receipt] of receipts) {
    if (!receipt.sameScope()) continue;
    if (receipt.status === "joined") missing.delete(key);
    else if (!presentIds.has(receipt.id))
      missing.set(key, { ...receipt, status: receipt.status });
  }
  return [...missing.values()];
}

export function currentSearchJoinReceipt(
  store: SearchJoinStore,
  receipt: SearchJoinReceipt,
) {
  return (
    store.get(searchJoinReceiptsAtom).get(searchJoinKey(store, receipt.id)) ===
      receipt && receipt.sameScope()
  );
}

export function hasOtherSearchJoinWithName(
  originals: ReadonlyMap<string, SearchJoinOriginal>,
  receipts: ReadonlyMap<string, SearchJoinReceipt>,
  id: string,
  name: string,
) {
  return (
    [...originals.values()].some(
      (original) =>
        original.id !== id && original.name === name && original.sameScope(),
    ) ||
    [...receipts.values()].some(
      (receipt) =>
        receipt.id !== id &&
        receipt.name === name &&
        receipt.status !== "joined" &&
        receipt.sameScope(),
    )
  );
}
