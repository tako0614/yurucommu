import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  createCommunityInvite,
  fetchCommunityInvites,
  revokeCommunityInvite,
  type CommunityDetail,
  type CommunityInvite,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityInvitesOptions {
  community: Accessor<CommunityDetail | null>;
  setError: Setter<string | null>;
  t: Translate;
}

/** Owns invitation loading, creation, revocation and the displayed new code. */
export function useCommunityInvites({
  community,
  setError,
  t,
}: CommunityInvitesOptions) {
  const [inviteCode, setInviteCode] = createSignal<string | null>(null);
  const [creatingInvite, setCreatingInvite] = createSignal(false);
  const [invites, setInvites] = createSignal<CommunityInvite[]>([]);
  const [loadingInvites, setLoadingInvites] = createSignal(false);
  const [revokingInvite, setRevokingInvite] = createSignal<
    Record<string, boolean>
  >({});

  const loadInvites = async (name: string) => {
    setLoadingInvites(true);
    try {
      setInvites(await fetchCommunityInvites(name));
    } catch (e) {
      console.error("Failed to load invites:", e);
    } finally {
      setLoadingInvites(false);
    }
  };

  const handleCreateInvite = async () => {
    const comm = community();
    if (!comm || creatingInvite()) return;
    setCreatingInvite(true);
    try {
      const result = await createCommunityInvite(comm.name);
      setInviteCode(result.invite_id);
      // Refresh the list so the freshly-minted invite shows in the management
      // panel (and can be revoked).
      await loadInvites(comm.name);
    } catch (e) {
      console.error("Failed to create invite:", e);
      setError(t("common.error"));
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRevokeInvite = async (invite: CommunityInvite) => {
    const comm = community();
    if (!comm || revokingInvite()[invite.id]) return;
    setRevokingInvite((prev) => ({ ...prev, [invite.id]: true }));
    try {
      await revokeCommunityInvite(comm.name, invite.id);
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (e) {
      console.error("Failed to revoke invite:", e);
      setError(t("members.revokeFailed"));
    } finally {
      setRevokingInvite((prev) => ({ ...prev, [invite.id]: false }));
    }
  };

  return {
    inviteCode,
    creatingInvite,
    invites,
    loadingInvites,
    revokingInvite,
    clearInviteCodeForRouteChange: () => setInviteCode(null),
    clearInvites: () => setInvites([]),
    loadInvites,
    handleCreateInvite,
    handleRevokeInvite,
  };
}
