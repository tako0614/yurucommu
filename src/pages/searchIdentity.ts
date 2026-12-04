import { atom } from "jotai/vanilla";
import type { useStore } from "solid-jotai";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";

export type SearchIdentityStore = ReturnType<typeof useStore>;

export function createSearchIdentity() {
  const actorIdAtom = atom((get) => get(actorAtom)?.ap_id ?? null);
  const hostedUserIdAtom = atom((get) => get(hostedUserAtom)?.id ?? null);
  const scopeAtom = atom((get) => {
    get(actorIdAtom);
    get(hostedUserIdAtom);
    get(selectedInstanceIdAtom);
    get(authSessionEpochAtom);
    return Symbol();
  });

  const keyForTarget = (store: SearchIdentityStore, targetId: string) =>
    JSON.stringify([
      store.get(actorIdAtom),
      store.get(selectedInstanceIdAtom),
      store.get(hostedUserIdAtom),
      targetId,
    ]);

  return { actorIdAtom, scopeAtom, keyForTarget };
}

// The route and engagement actions share this scope. Community joins create
// their own scope so their receipt subscription keeps its own lifetime.
export const searchIdentity = createSearchIdentity();
