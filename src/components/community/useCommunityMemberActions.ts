import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  removeCommunityMember,
  updateCommunityMemberRole,
  type CommunityDetail,
  type CommunityMember,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

type MemberRole = "owner" | "moderator" | "member";

interface CommunityMemberActionsOptions {
  community: Accessor<CommunityDetail | null>;
  setCommunity: Setter<CommunityDetail | null>;
  setMembers: Setter<CommunityMember[]>;
  actorApId: () => string;
  t: Translate;
}

/** Owns member role and removal confirmations, requests, and local settlement. */
export function useCommunityMemberActions({
  community,
  setCommunity,
  setMembers,
  actorApId,
  t,
}: CommunityMemberActionsOptions) {
  const [memberActionError, setMemberActionError] = createSignal<string | null>(
    null,
  );
  const [updatingMemberRole, setUpdatingMemberRole] = createSignal<
    Record<string, boolean>
  >({});
  const [removingMember, setRemovingMember] = createSignal<
    Record<string, boolean>
  >({});
  const [pendingOwnerPromotion, setPendingOwnerPromotion] =
    createSignal<CommunityMember | null>(null);
  const [pendingMemberRemoval, setPendingMemberRemoval] =
    createSignal<CommunityMember | null>(null);

  const handleUpdateMemberRole = (
    member: CommunityMember,
    role: MemberRole,
  ) => {
    // Promoting to owner is a privilege transfer — stage it behind a confirm
    // rather than acting on the first click.
    if (role === "owner") {
      setPendingOwnerPromotion(member);
      return;
    }
    void doUpdateMemberRole(member, role);
  };

  const doUpdateMemberRole = async (
    member: CommunityMember,
    role: MemberRole,
  ) => {
    const comm = community();
    if (!comm) return;
    if (member.role === role || updatingMemberRole()[member.ap_id]) return;
    setMemberActionError(null);
    setUpdatingMemberRole((prev) => ({ ...prev, [member.ap_id]: true }));
    try {
      await updateCommunityMemberRole(comm.name, member.ap_id, role);
      setMembers((prev) =>
        prev.map((m) => (m.ap_id === member.ap_id ? { ...m, role } : m)),
      );
      if (member.ap_id === actorApId()) {
        setCommunity((prev) => (prev ? { ...prev, member_role: role } : prev));
      }
    } catch (e) {
      console.error("Failed to update member role:", e);
      setMemberActionError(t("common.error"));
    } finally {
      setUpdatingMemberRole((prev) => ({ ...prev, [member.ap_id]: false }));
    }
  };

  const confirmOwnerPromotion = () => {
    const member = pendingOwnerPromotion();
    setPendingOwnerPromotion(null);
    if (member) void doUpdateMemberRole(member, "owner");
  };

  // Kick: stage behind the shared ConfirmSheet (destructive), then call the
  // backend DELETE /members/:id, drop the member locally, and decrement the
  // member count on success.
  const handleRemoveMember = (member: CommunityMember) => {
    setPendingMemberRemoval(member);
  };

  const doRemoveMember = async (member: CommunityMember) => {
    const comm = community();
    if (!comm) return;
    if (removingMember()[member.ap_id]) return;
    setMemberActionError(null);
    setRemovingMember((prev) => ({ ...prev, [member.ap_id]: true }));
    try {
      await removeCommunityMember(comm.name, member.ap_id);
      setMembers((prev) => prev.filter((m) => m.ap_id !== member.ap_id));
      setCommunity((prev) =>
        prev
          ? { ...prev, member_count: Math.max(0, prev.member_count - 1) }
          : prev,
      );
    } catch (e) {
      console.error("Failed to remove member:", e);
      setMemberActionError(t("members.removeFailed"));
    } finally {
      setRemovingMember((prev) => ({ ...prev, [member.ap_id]: false }));
    }
  };

  const confirmMemberRemoval = () => {
    const member = pendingMemberRemoval();
    setPendingMemberRemoval(null);
    if (member) void doRemoveMember(member);
  };

  return {
    memberActionError,
    updatingMemberRole,
    removingMember,
    pendingOwnerPromotion,
    pendingMemberRemoval,
    handleUpdateMemberRole,
    handleRemoveMember,
    confirmOwnerPromotion,
    cancelOwnerPromotion: () => setPendingOwnerPromotion(null),
    confirmMemberRemoval,
    cancelMemberRemoval: () => setPendingMemberRemoval(null),
  };
}
