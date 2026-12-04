import {
  atom,
  type Atom,
  type Getter,
  type PrimitiveAtom,
  type WritableAtom,
} from "jotai/vanilla";
import { tAtom } from "../i18n/state.ts";
import { getAuthStrategy } from "../lib/plugin.ts";

interface HostedInstanceActionAtoms {
  authGenerationAtom: Atom<number>;
  logoutBusyAtom: Atom<boolean>;
  instancesLoadingAtom: PrimitiveAtom<boolean>;
  authErrorAtom: PrimitiveAtom<string | null>;
  checkAuthAtom: WritableAtom<null, [], Promise<void>>;
}

export function createHostedInstanceActions({
  authGenerationAtom,
  logoutBusyAtom,
  instancesLoadingAtom,
  authErrorAtom,
  checkAuthAtom,
}: HostedInstanceActionAtoms) {
  function captureHostedAttempt(get: Getter) {
    if (get(logoutBusyAtom)) return null;
    const authStrategy = getAuthStrategy();
    const generation = get(authGenerationAtom);
    const current = () =>
      generation === get(authGenerationAtom) &&
      authStrategy === getAuthStrategy() &&
      !get(logoutBusyAtom);
    return { authStrategy, current };
  }

  const completeSetupAtom = atom(null, async (get, set, username: string) => {
    const attempt = captureHostedAttempt(get);
    if (!attempt) return false;
    const { authStrategy, current } = attempt;
    if (authStrategy.mode !== "hosted" || !authStrategy.completeSetup) {
      return false;
    }
    const success = await authStrategy.completeSetup(username);
    if (!current()) return false;
    if (success) await set(checkAuthAtom);
    return current() ? success : false;
  });

  const selectInstanceAtom = atom(
    null,
    async (get, set, instanceId: string) => {
      const attempt = captureHostedAttempt(get);
      if (!attempt) return;
      const { authStrategy, current } = attempt;
      if (authStrategy.mode !== "hosted" || !authStrategy.selectInstance)
        return;
      set(instancesLoadingAtom, true);
      try {
        await authStrategy.selectInstance(instanceId);
      } catch (e) {
        if (!current()) return;
        console.error("Failed to select instance:", e);
        set(authErrorAtom, get(tAtom)("auth.instanceSelectFailed"));
      } finally {
        if (current()) {
          await set(checkAuthAtom);
          if (current()) set(instancesLoadingAtom, false);
        }
      }
    },
  );

  const rebuildInstanceAtom = atom(
    null,
    async (get, set, instanceId: string) => {
      const attempt = captureHostedAttempt(get);
      if (!attempt) return false;
      const { authStrategy, current } = attempt;
      if (authStrategy.mode !== "hosted" || !authStrategy.rebuildInstance) {
        return false;
      }
      set(instancesLoadingAtom, true);
      let success = false;
      try {
        success = await authStrategy.rebuildInstance(instanceId);
      } catch (e) {
        if (!current()) return false;
        console.error("Failed to rebuild instance:", e);
        set(authErrorAtom, get(tAtom)("auth.instanceRebuildFailed"));
      } finally {
        if (current()) {
          await set(checkAuthAtom);
          if (current()) set(instancesLoadingAtom, false);
        }
      }
      return current() ? success : false;
    },
  );

  return { completeSetupAtom, selectInstanceAtom, rebuildInstanceAtom };
}
