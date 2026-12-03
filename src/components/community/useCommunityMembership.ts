import { createSignal, type Accessor, type Setter } from "solid-js";
import { useSetAtom } from "solid-jotai";
import {
  leaveCommunityScopeAtom,
  refreshScopesAtom,
} from "../../atoms/scope.ts";
import {
  joinCommunity,
  leaveCommunity,
  type CommunityDetail,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityMembershipOptions {
  community: Accessor<CommunityDetail | null>;
  setCommunity: Setter<CommunityDetail | null>;
  setError: (message: string) => void;
  t: Translate;
}

export function useCommunityMembership({
  community,
  setCommunity,
  setError,
  t,
}: CommunityMembershipOptions) {
  const refreshScopes = useSetAtom(refreshScopesAtom);
  const leaveCommunityScope = useSetAtom(leaveCommunityScopeAtom);
  const [joining, setJoining] = createSignal(false);
  const [invitePromptOpen, setInvitePromptOpen] = createSignal(false);
  const [inviteInput, setInviteInput] = createSignal("");
  const [confirmLeave, setConfirmLeave] = createSignal(false);

  const beginMembershipChange = () => {
    const comm = community();
    if (!comm || joining()) return null;
    setJoining(true);
    return comm;
  };

  const handleJoin = async () => {
    const comm = community();
    if (!comm || joining()) return;
    // Invite-only communities need a code: open the styled prompt sheet instead
    // of a raw window.prompt. The sheet's submit calls runJoin with the code.
    if (comm.join_policy === "invite") {
      setInviteInput("");
      setInvitePromptOpen(true);
      return;
    }
    await runJoin();
  };

  const submitInviteJoin = async (e: Event) => {
    e.preventDefault();
    const code = inviteInput().trim();
    if (!code || joining()) return;
    setInvitePromptOpen(false);
    await runJoin(code);
  };

  const runJoin = async (inviteId?: string) => {
    const comm = beginMembershipChange();
    if (!comm) return;
    try {
      const result = await joinCommunity(comm.name, { inviteId });
      if (result.status === "pending") {
        setCommunity((prev) =>
          prev ? { ...prev, join_status: "pending" } : null,
        );
      } else {
        const updated: CommunityDetail | null = community()
          ? {
              ...community()!,
              is_member: true,
              member_role: community()!.member_role ?? "member",
              join_status: null,
              member_count: community()!.member_count + 1,
            }
          : null;
        setCommunity(updated);
        // Surface the joined community as a selectable filter pill without
        // narrowing home to it — joining is a membership action, not a
        // deliberate view choice (the user is already ON the community page).
        await refreshScopes();
      }
    } catch (e) {
      console.error("Failed to join:", e);
      setError(t("common.error"));
    } finally {
      setJoining(false);
    }
  };

  const handleLeave = async () => {
    const comm = beginMembershipChange();
    if (!comm) return;
    try {
      await leaveCommunity(comm.name);
      setCommunity((prev) =>
        prev
          ? { ...prev, is_member: false, member_count: prev.member_count - 1 }
          : null,
      );
      // Parity with the join path: refresh the scope picker so this community
      // drops out of the switcher, and clear the home filter if it was narrowed
      // to it — otherwise both stay stale until a full reload.
      await leaveCommunityScope(comm.ap_id);
    } catch (e) {
      console.error("Failed to leave:", e);
      setError(t("common.error"));
    } finally {
      setJoining(false);
      setConfirmLeave(false);
    }
  };

  return {
    joining,
    invitePromptOpen,
    closeInvitePrompt: () => setInvitePromptOpen(false),
    inviteInput,
    setInviteInput,
    confirmLeave,
    requestLeave: () => setConfirmLeave(true),
    cancelLeave: () => setConfirmLeave(false),
    handleJoin,
    submitInviteJoin,
    handleLeave,
  };
}
