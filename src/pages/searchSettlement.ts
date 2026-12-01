import type { Atom } from "jotai/vanilla";
import type { useStore } from "solid-jotai";
import { instancesLoadingAtom, logoutBusyAtom } from "../atoms/auth.ts";

// A response can arrive during a connection check. Keep its original lock and
// outcome until the check finishes, or discard it if its identity scope changes.
export function settleSearchWhenReady(
  store: ReturnType<typeof useStore>,
  scopeAtom: Atom<symbol>,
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
        subscribe(store.sub(scopeAtom, inspect));
        subscribe(store.sub(logoutBusyAtom, inspect));
      }
      inspect();
    } catch (error) {
      if (finish()) reject(error);
    }
  });
}
