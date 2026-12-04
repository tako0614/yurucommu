import { createSignal } from "solid-js";
import { useAtomValue, useSetAtom } from "solid-jotai";
import {
  accountsAtom,
  accountsErrorAtom,
  accountsLoadingAtom,
  createAccountAtom,
  currentApIdAtom,
  loadAccountsAtom,
  switchAccountAtom,
} from "../../atoms/accounts.ts";
import type { Translate } from "../../lib/i18n.tsx";
import { SettingsAccountsSection } from "./SettingsAccountsSection.tsx";

interface SettingsAccountListOptions {
  t: Translate;
  reportSwitchFailure: () => void;
}

export function createSettingsAccountList({
  t,
  reportSwitchFailure,
}: SettingsAccountListOptions) {
  const accounts = useAtomValue(accountsAtom);
  const accountsLoading = useAtomValue(accountsLoadingAtom);
  const accountsError = useAtomValue(accountsErrorAtom);
  const currentApId = useAtomValue(currentApIdAtom);
  const doLoadAccounts = useSetAtom(loadAccountsAtom);
  const doSwitchAccount = useSetAtom(switchAccountAtom);
  const doCreateAccount = useSetAtom(createAccountAtom);
  const [showCreateAccount, setShowCreateAccount] = createSignal(false);
  const [newUsername, setNewUsername] = createSignal("");
  const [newDisplayName, setNewDisplayName] = createSignal("");
  const [createError, setCreateError] = createSignal<string | null>(null);
  const usernamePattern = /^[a-zA-Z0-9_]+$/;
  const normalizedUsername = () => newUsername().trim();
  const isUsernameValid = () =>
    normalizedUsername().length > 0 &&
    usernamePattern.test(normalizedUsername());
  const [switching, setSwitching] = createSignal(false);

  const resetCreateAccount = () => {
    setShowCreateAccount(false);
    setNewUsername("");
    setNewDisplayName("");
    setCreateError(null);
  };

  const handleToggleCreate = (open: boolean) => {
    if (open) {
      setShowCreateAccount(true);
    } else {
      resetCreateAccount();
    }
  };

  const handleSwitchAccount = async (apId: string) => {
    if (apId === currentApId()) return;
    setSwitching(true);
    try {
      // switchAccountAtom reloads the page on success; only reached on error.
      await doSwitchAccount(apId);
    } catch (e) {
      console.error("Failed to switch account:", e);
      reportSwitchFailure();
    } finally {
      setSwitching(false);
    }
  };

  const [creatingAccount, setCreatingAccount] = createSignal(false);
  const handleCreateAccount = async () => {
    // In-flight guard: a double-tap would otherwise create two accounts.
    if (creatingAccount()) return;
    if (!normalizedUsername()) {
      setCreateError(t("settings.usernameRequired"));
      return;
    }
    if (!usernamePattern.test(normalizedUsername())) {
      setCreateError(t("settings.usernamePatternError"));
      return;
    }
    setCreateError(null);
    setCreatingAccount(true);
    try {
      await doCreateAccount({
        username: normalizedUsername(),
        name: newDisplayName().trim() || undefined,
      });
      resetCreateAccount();
    } catch (e: unknown) {
      setCreateError(
        e instanceof Error ? e.message : t("settings.createAccountFailed"),
      );
    } finally {
      setCreatingAccount(false);
    }
  };

  const AccountList = (props: { onBack: () => void }) => (
    <SettingsAccountsSection
      accounts={accounts()}
      loading={accountsLoading()}
      loadError={accountsError()}
      onRetry={() => doLoadAccounts()}
      switching={switching()}
      showCreateAccount={showCreateAccount()}
      newUsername={newUsername()}
      newDisplayName={newDisplayName()}
      createError={createError()}
      isUsernameValid={isUsernameValid()}
      onBack={props.onBack}
      onSwitchAccount={handleSwitchAccount}
      onToggleCreate={handleToggleCreate}
      onChangeUsername={setNewUsername}
      onChangeDisplayName={setNewDisplayName}
      onCreate={handleCreateAccount}
      onResetCreate={resetCreateAccount}
      t={t}
    />
  );

  return { loadAccounts: doLoadAccounts, AccountList };
}
