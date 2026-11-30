import { createSignal, For, Show } from "solid-js";
import type { CommunityInvite } from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityInvitesSectionProps {
  canManage: boolean;
  joinPolicy: string | undefined;
  inviteCode: string | null;
  creatingInvite: boolean;
  invites: CommunityInvite[];
  loadingInvites: boolean;
  revokingInvite: Record<string, boolean>;
  onCreateInvite: () => void;
  onRevokeInvite: (invite: CommunityInvite) => void;
  t: Translate;
}

export function CommunityInvitesSection(props: CommunityInvitesSectionProps) {
  // Keep copy feedback at the lifetime of the members tab. Permission and
  // join-policy changes can temporarily hide the controls.
  // Brief "Copied" feedback after copying the freshly-created invite code, so the
  // owner doesn't have to hand-select the code text to share it.
  const [inviteCopied, setInviteCopied] = createSignal(false);
  const copyInvite = async () => {
    const code = props.inviteCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 1800);
    } catch {
      // Clipboard denied (insecure context / permissions) — leave the code
      // visible for manual selection.
    }
  };
  return (
    <Show when={props.canManage && props.joinPolicy === "invite"}>
      <div class="mt-4 p-3 bg-neutral-800/50 border border-neutral-800 rounded-lg">
        <div class="text-sm font-semibold text-neutral-300 mb-2">
          {props.t("members.inviteCode")}
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={props.onCreateInvite}
            disabled={props.creatingInvite}
            class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-accent text-white rounded-full transition-colors disabled:opacity-50"
          >
            {props.creatingInvite
              ? props.t("members.creatingInvite")
              : props.t("members.createInvite")}
          </button>
          <Show when={props.inviteCode}>
            <span class="px-2 py-1 text-xs bg-neutral-800 text-neutral-200 rounded font-mono">
              {props.inviteCode}
            </span>
            <button
              type="button"
              onClick={copyInvite}
              aria-label={props.t("members.copyInvite")}
              class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-neutral-800 text-neutral-200 rounded-full hover:bg-neutral-700 transition-colors"
            >
              {inviteCopied()
                ? props.t("members.inviteCopied")
                : props.t("members.copyInvite")}
            </button>
          </Show>
        </div>

        {/* Outstanding invites with their state + a revoke control, so a
            leaked/over-shared code can actually be invalidated from the app. */}
        <Show when={!props.loadingInvites} fallback={null}>
          <Show
            when={props.invites.length > 0}
            fallback={
              <div class="mt-3 text-xs text-neutral-500">
                {props.t("members.noInvites")}
              </div>
            }
          >
            <div class="mt-3 space-y-2">
              <For each={props.invites}>
                {(invite) => {
                  const used = () => invite.used_at !== null;
                  const expired = () =>
                    !used() &&
                    invite.expires_at !== null &&
                    invite.expires_at <= new Date().toISOString();
                  return (
                    <div class="flex items-center gap-2 text-xs">
                      <span class="font-mono text-neutral-300 truncate">
                        {invite.id}
                      </span>
                      <span
                        class="px-1.5 py-0.5 rounded"
                        classList={{
                          "bg-neutral-800 text-neutral-400":
                            used() || expired(),
                          "bg-green-500/15 text-green-400":
                            !used() && !expired(),
                        }}
                      >
                        {used()
                          ? props.t("members.inviteUsed")
                          : expired()
                            ? props.t("members.inviteExpired")
                            : props.t("members.inviteActive")}
                      </span>
                      <Show when={!used()}>
                        <button
                          type="button"
                          onClick={() => props.onRevokeInvite(invite)}
                          disabled={props.revokingInvite[invite.id]}
                          class="ml-auto inline-flex min-h-11 min-w-11 md:min-h-0 md:min-w-0 items-center justify-end px-1 text-rose-400 hover:text-rose-300 disabled:opacity-50 shrink-0"
                        >
                          {props.t("members.revokeInvite")}
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  );
}
