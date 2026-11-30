import { atom } from "jotai/vanilla";
import {
  type AccountInfo,
  createAccount,
  fetchAccounts,
  switchAccount,
} from "../lib/api.ts";
import { tAtom } from "../i18n/state.ts";

export const accountsAtom = atom<AccountInfo[]>([]);
export const currentApIdAtom = atom("");
export const accountsLoadingAtom = atom(false);
export const accountsErrorAtom = atom<string | null>(null);
export const showAccountSwitcherAtom = atom(false);

export const loadAccountsAtom = atom(null, async (get, set) => {
  set(accountsLoadingAtom, true);
  set(accountsErrorAtom, null);
  try {
    const data = await fetchAccounts();
    set(accountsAtom, data.accounts);
    set(currentApIdAtom, data.current_ap_id);
  } catch (e) {
    console.error("Failed to load accounts:", e);
    set(accountsErrorAtom, get(tAtom)("settings.accountsLoadFailed"));
  } finally {
    set(accountsLoadingAtom, false);
  }
});

export const switchAccountAtom = atom(null, async (get, _set, apId: string) => {
  if (apId === get(currentApIdAtom)) return;
  await switchAccount(apId);
  window.location.reload();
});

// Create a new account and push it into the shared account list so the
// switcher (AppMenu / Settings) stays current without a refetch. The newly
// created account is not made current here; the caller decides whether to
// switch to it.
export const createAccountAtom = atom(
  null,
  async (_get, set, payload: { username: string; name?: string }) => {
    const account = await createAccount(payload.username, payload.name);
    set(accountsAtom, (prev) => [...prev, account]);
    return account;
  },
);
