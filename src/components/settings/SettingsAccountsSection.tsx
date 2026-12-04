import { For, Show } from "solid-js";
import { useAtomValue } from "solid-jotai";
import type { AccountInfo } from "../../lib/api.ts";
import { currentApIdAtom } from "../../atoms/accounts.ts";
import { UserAvatar } from "../UserAvatar.tsx";
import { UserListSkeleton } from "../skeletons/PageSkeletons.tsx";
import { isComposingKey } from "../../lib/ime.ts";
import { CloseIcon } from "../icons/NavigationIcons.tsx";
import { CheckIcon, PlusIcon } from "./SettingsIcons.tsx";
import { SettingsSectionHeader } from "./SettingsSectionHeader.tsx";
import type { Translate } from "../../lib/i18n.tsx";

interface SettingsAccountsSectionProps {
  accounts: AccountInfo[];
  loading: boolean;
  /** Set when the account list fetch failed (shown as an inline banner + retry). */
  loadError?: string | null;
  onRetry?: () => void;
  switching: boolean;
  showCreateAccount: boolean;
  newUsername: string;
  newDisplayName: string;
  createError: string | null;
  isUsernameValid: boolean;
  onBack: () => void;
  onSwitchAccount: (apId: string) => void;
  onToggleCreate: (open: boolean) => void;
  onChangeUsername: (value: string) => void;
  onChangeDisplayName: (value: string) => void;
  onCreate: () => void;
  onResetCreate: () => void;
  t: Translate;
}

export function SettingsAccountsSection(props: SettingsAccountsSectionProps) {
  const currentApId = useAtomValue(currentApIdAtom);
  return (
    <div class="flex flex-col h-full">
      <SettingsSectionHeader
        title={props.t("settings.switchAccount")}
        onBack={props.onBack}
      />
      <div class="flex-1 overflow-y-auto">
        <Show when={!props.loading} fallback={<UserListSkeleton count={4} />}>
          <Show when={props.loadError}>
            <div
              role="alert"
              class="m-4 p-3 rounded-lg bg-rose-500/10 flex items-center justify-between gap-3"
            >
              <span class="text-sm text-rose-300">{props.loadError}</span>
              <Show when={props.onRetry}>
                <button
                  type="button"
                  onClick={() => props.onRetry?.()}
                  class="min-h-11 md:min-h-0 px-2 text-sm text-accent hover:underline shrink-0"
                >
                  {props.t("common.retry")}
                </button>
              </Show>
            </div>
          </Show>
          {/* Account list */}
          <For each={props.accounts}>
            {(account) => (
              <button
                type="button"
                onClick={() => props.onSwitchAccount(account.ap_id)}
                disabled={props.switching}
                class="w-full flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/60 transition-colors disabled:opacity-50"
              >
                <UserAvatar
                  avatarUrl={account.icon_url}
                  name={account.name || account.preferred_username}
                  size={48}
                />
                <div class="flex-1 min-w-0 text-left">
                  <div class="font-bold text-white truncate">
                    {account.name || account.preferred_username}
                  </div>
                  <div class="text-neutral-500 truncate">
                    @{account.preferred_username}
                  </div>
                </div>
                <Show when={account.ap_id === currentApId()}>
                  <CheckIcon />
                </Show>
              </button>
            )}
          </For>

          {/* Create new account button */}
          <Show
            when={props.showCreateAccount}
            fallback={
              <button
                type="button"
                onClick={() => props.onToggleCreate(true)}
                class="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-800/60 transition-colors text-accent"
              >
                <div class="w-12 h-12 rounded-full bg-neutral-800 flex items-center justify-center">
                  <PlusIcon />
                </div>
                <span>{props.t("settings.createNewAccount")}</span>
              </button>
            }
          >
            <div class="p-4 border-t border-neutral-800">
              <div class="flex items-center justify-between mb-4">
                <h2 class="font-bold">{props.t("settings.newAccount")}</h2>
                <button
                  type="button"
                  onClick={props.onResetCreate}
                  aria-label={props.t("common.close")}
                  class="-mr-2 flex min-h-11 min-w-11 items-center justify-center p-2 md:mr-0 md:min-h-0 md:min-w-0 md:p-1 hover:bg-neutral-800 rounded-full"
                >
                  <CloseIcon />
                </button>
              </div>
              <p class="mb-3 text-sm text-neutral-400">
                {props.t("settings.accountOwnershipHint")}
              </p>
              <Show when={props.createError}>
                <div
                  role="alert"
                  class="mb-3 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm"
                >
                  {props.createError}
                </div>
              </Show>
              <div class="space-y-3">
                <div>
                  <label
                    for="new-account-username"
                    class="block text-sm text-neutral-400 mb-1"
                  >
                    {props.t("settings.usernameLabel")}
                  </label>
                  <input
                    id="new-account-username"
                    type="text"
                    value={props.newUsername}
                    onInput={(e) =>
                      props.onChangeUsername(e.currentTarget.value)
                    }
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !isComposingKey(e) &&
                        props.isUsernameValid
                      ) {
                        e.preventDefault();
                        props.onCreate();
                      }
                    }}
                    placeholder="username"
                    pattern="^[a-zA-Z0-9_]+$"
                    required
                    class="w-full min-h-11 md:min-h-0 bg-neutral-800 rounded-lg px-3 py-2 text-white placeholder-neutral-500 outline-none focus:ring-2 focus:ring-accent"
                  />
                  <p class="text-xs text-neutral-500 mt-1">
                    {props.t("settings.usernameHint")}
                  </p>
                </div>
                <div>
                  <label
                    for="new-account-display-name"
                    class="block text-sm text-neutral-400 mb-1"
                  >
                    {props.t("settings.displayName")}
                  </label>
                  <input
                    id="new-account-display-name"
                    type="text"
                    value={props.newDisplayName}
                    onInput={(e) =>
                      props.onChangeDisplayName(e.currentTarget.value)
                    }
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !isComposingKey(e) &&
                        props.isUsernameValid
                      ) {
                        e.preventDefault();
                        props.onCreate();
                      }
                    }}
                    placeholder={props.t("settings.displayName")}
                    class="w-full min-h-11 md:min-h-0 bg-neutral-800 rounded-lg px-3 py-2 text-white placeholder-neutral-500 outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>
                <button
                  type="button"
                  onClick={props.onCreate}
                  disabled={!props.isUsernameValid}
                  class="w-full min-h-11 md:min-h-0 py-2 bg-accent rounded-lg font-bold transition-colors disabled:opacity-50"
                >
                  {props.t("groups.create")}
                </button>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}
