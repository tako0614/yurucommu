import { atom, type SetStateAction } from "jotai/vanilla";
import {
  actorAtom,
  observedActorIdentityVersionAtom,
  observedHostedIdentityVersionAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
} from "./auth.ts";

// Keep display state with its observed actor, hosted user, and selected
// instance. Attempt epochs separately fence in-flight requests.
const observedIdentityAtom = atom((get) =>
  JSON.stringify([
    get(actorAtom)?.ap_id ?? null,
    get(observedActorIdentityVersionAtom),
    get(selectedInstanceIdAtom),
    get(hostedUserAtom)?.id ?? null,
    get(observedHostedIdentityVersionAtom),
  ]),
);
const observedInstanceMarkerAtom = atom((get) => {
  get(selectedInstanceIdAtom);
  return {};
});
export const observedIdentityMarkerAtom = atom((get) => {
  get(observedIdentityAtom);
  get(observedInstanceMarkerAtom);
  return {};
});
export function identityScopedAtom<T>(initial: T) {
  const value = atom<{ marker: object; value: T } | null>(null);
  return atom(
    (get) => {
      const prior = get(value);
      return prior?.marker === get(observedIdentityMarkerAtom)
        ? prior.value
        : initial;
    },
    (get, set, update: SetStateAction<T>) => {
      const marker = get(observedIdentityMarkerAtom);
      const prior = get(value);
      const current = prior?.marker === marker ? prior.value : initial;
      const next =
        typeof update === "function"
          ? (update as (prev: T) => T)(current)
          : update;
      set(value, { marker, value: next });
    },
  );
}
