import { atom, type createStore } from "jotai/vanilla";
import type { Post } from "../types/index.ts";

type InteractionKind = "like" | "repost" | "bookmark" | "delete";
type InteractionScope = readonly [
  actorApId: string | null,
  instanceId: string | null,
  hostedUserId: string | null,
];
type InteractionAttempt = { key: string; token: symbol };
export type InteractionSettlement = {
  kind: InteractionKind;
  targetId: string;
  parentId: string;
  sameScope: () => boolean;
};
type InteractionObserver = (
  settlement: InteractionSettlement,
) => Promise<void> | void;
type InteractionRefreshView = {
  isMounted: () => boolean;
  disposed: Promise<void>;
  findTarget: (settlement: InteractionSettlement) => {
    isCurrent: () => boolean;
    apply: (fresh: Post) => void;
  } | null;
  loadPost: (id: string) => Promise<Post | null>;
  reportRefreshFailure: () => void;
};

// Locks follow the Provider across mounted detail pages. Each view separately
// owns its refreshes, which can be superseded by a newer read or action.
const pendingInteractionsAtom = atom<ReadonlyMap<string, symbol>>(new Map());
const interactionObserversAtom = atom<ReadonlySet<InteractionObserver>>(
  new Set<InteractionObserver>(),
);

export function createPostDetailInteractions(
  store: ReturnType<typeof createStore>,
  scope: () => InteractionScope,
) {
  const keyFor = (kind: InteractionKind, id: string) =>
    JSON.stringify([...scope(), kind, id]);
  const readTokens = new Map<string, symbol>();

  // The epoch is checked by each operation, while its lock stays visible after
  // an uncertain logout of the same actor, instance and hosted user.
  const pending = atom((get) => {
    const snapshot = get(pendingInteractionsAtom);
    return (kind: InteractionKind, id: string) =>
      snapshot.has(keyFor(kind, id));
  });
  const isPending = (kind: InteractionKind, id: string) =>
    store.get(pendingInteractionsAtom).has(keyFor(kind, id));

  const begin = (kind: InteractionKind, id: string) => {
    const key = keyFor(kind, id);
    if (store.get(pendingInteractionsAtom).has(key)) return null;
    readTokens.delete(key);
    const token = Symbol();
    store.set(pendingInteractionsAtom, (old) => new Map(old).set(key, token));
    return { key, token };
  };
  const finish = ({ key, token }: InteractionAttempt) => {
    store.set(pendingInteractionsAtom, (old) => {
      if (old.get(key) !== token) return old;
      const next = new Map(old);
      next.delete(key);
      return next;
    });
  };

  const beginRefresh = (kind: InteractionKind, id: string) => {
    const key = keyFor(kind, id);
    const token = Symbol();
    readTokens.set(key, token);
    return () => readTokens.get(key) === token;
  };

  const observe = (view: InteractionRefreshView) => {
    const observer: InteractionObserver = (settlement) => {
      if (!view.isMounted() || !settlement.sameScope()) return;
      const target = view.findTarget(settlement);
      if (!target) return;
      const ownsRead = beginRefresh(settlement.kind, settlement.targetId);
      const canApply = () =>
        view.isMounted() &&
        settlement.sameScope() &&
        target.isCurrent() &&
        ownsRead();
      const refresh = Promise.resolve()
        .then(() =>
          settlement.sameScope() ? view.loadPost(settlement.targetId) : null,
        )
        .then((fresh) => {
          if (!fresh || !canApply() || fresh.ap_id !== settlement.targetId)
            return;
          target.apply(fresh);
        })
        .catch((error) => {
          if (!canApply()) return;
          console.error("Failed to refresh confirmed interaction:", error);
          view.reportRefreshFailure();
        });
      // A replaced page must not keep a write locked while its read is pending.
      return Promise.race([refresh, view.disposed]);
    };
    store.set(interactionObserversAtom, (old) => new Set(old).add(observer));
    return () => {
      store.set(interactionObserversAtom, (old) => {
        const next = new Set(old);
        next.delete(observer);
        return next;
      });
    };
  };
  const notify = async (settlement: InteractionSettlement) => {
    const tasks: Promise<void>[] = [];
    for (const observer of store.get(interactionObserversAtom)) {
      try {
        const task = observer(settlement);
        if (task) tasks.push(task);
      } catch (error) {
        console.error("Failed to notify interaction observer:", error);
      }
    }
    await Promise.allSettled(tasks);
  };

  return { pending, isPending, begin, finish, observe, notify };
}
