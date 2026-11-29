import { atom, type createStore } from "jotai/vanilla";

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

  const observe = (observer: InteractionObserver) => {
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

  return { pending, isPending, begin, finish, beginRefresh, observe, notify };
}
