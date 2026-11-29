import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { CommunityDetail, CommunityMember } from "../../lib/api.ts";

const updateCommunityMemberRole = mock(
  async (_name: string, _apId: string, _role: string): Promise<void> => {},
);
const removeCommunityMember = mock(
  async (_name: string, _apId: string): Promise<void> => {},
);
mock.module("../../lib/api.ts", () => ({
  updateCommunityMemberRole,
  removeCommunityMember,
}));

const { useCommunityMemberActions } =
  await import("./useCommunityMemberActions.ts");

const owner: CommunityMember = {
  ap_id: "https://example.test/ap/users/you",
  name: "You",
  preferred_username: "you",
  username: "you",
  role: "owner",
} as CommunityMember;
const member: CommunityMember = {
  ap_id: "https://example.test/ap/users/ren",
  name: "Ren",
  preferred_username: "ren",
  username: "ren",
  role: "member",
} as CommunityMember;
const baseCommunity: CommunityDetail = {
  ap_id: "https://example.test/ap/groups/kissa",
  name: "kissa",
  display_name: "Kissa Builders",
  summary: "Coffee & build notes",
  icon_url: null,
  visibility: "public",
  join_policy: "open",
  post_policy: "members",
  member_count: 2,
  post_count: 5,
  created_by: owner.ap_id,
  created_at: "2026-07-01T10:00:00.000Z",
  is_member: true,
  member_role: "owner",
};

afterEach(() => {
  updateCommunityMemberRole.mockClear();
  updateCommunityMemberRole.mockImplementation(async () => {});
  removeCommunityMember.mockClear();
  removeCommunityMember.mockImplementation(async () => {});
});

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const settleActions = () => new Promise<void>((done) => setTimeout(done, 0));

function harness() {
  return createRoot((dispose) => {
    const [community, setCommunity] = createSignal<CommunityDetail | null>(
      baseCommunity,
    );
    const [members, setMembers] = createSignal([owner, member]);
    const actions = useCommunityMemberActions({
      community,
      setCommunity,
      setMembers,
      actorApId: () => owner.ap_id,
      t: (key) => key,
    });
    return { dispose, community, setCommunity, members, setMembers, actions };
  });
}

test("owner promotion waits for confirmation, then locks and updates the member", async () => {
  const pending = deferred();
  updateCommunityMemberRole.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  h.actions.handleUpdateMemberRole(member, "owner");
  expect(h.actions.pendingOwnerPromotion()).toBe(member);
  expect(updateCommunityMemberRole).toHaveBeenCalledTimes(0);
  h.actions.cancelOwnerPromotion();
  expect(h.actions.pendingOwnerPromotion()).toBeNull();
  h.actions.handleUpdateMemberRole(member, "owner");
  h.actions.confirmOwnerPromotion();
  expect(h.actions.pendingOwnerPromotion()).toBeNull();
  expect(updateCommunityMemberRole).toHaveBeenCalledWith(
    "kissa",
    member.ap_id,
    "owner",
  );
  expect(h.actions.updatingMemberRole()[member.ap_id]).toBe(true);
  h.actions.handleUpdateMemberRole(member, "moderator");
  expect(updateCommunityMemberRole).toHaveBeenCalledTimes(1);
  pending.resolve();
  await settleActions();
  expect(h.members().find((m) => m.ap_id === member.ap_id)?.role).toBe("owner");
  expect(h.actions.updatingMemberRole()[member.ap_id]).toBe(false);
  h.dispose();
});

test("role settlement retains the original late response and self-role update", async () => {
  const pending = deferred();
  updateCommunityMemberRole.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  h.actions.handleUpdateMemberRole(owner, "moderator");
  expect(updateCommunityMemberRole).toHaveBeenCalledWith(
    "kissa",
    owner.ap_id,
    "moderator",
  );
  h.setCommunity({ ...baseCommunity, name: "other", member_role: "owner" });
  h.setMembers([{ ...owner, role: "owner" }]);
  pending.resolve();
  await settleActions();
  expect(h.members()[0].role).toBe("moderator");
  expect(h.community()?.member_role).toBe("moderator");
  h.dispose();
});

test("removal waits for confirmation and settles against current rows/count", async () => {
  const pending = deferred();
  removeCommunityMember.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  h.actions.handleRemoveMember(member);
  expect(h.actions.pendingMemberRemoval()).toBe(member);
  expect(removeCommunityMember).toHaveBeenCalledTimes(0);
  h.actions.cancelMemberRemoval();
  expect(h.actions.pendingMemberRemoval()).toBeNull();
  h.actions.handleRemoveMember(member);
  h.actions.confirmMemberRemoval();
  expect(h.actions.pendingMemberRemoval()).toBeNull();
  expect(removeCommunityMember).toHaveBeenCalledWith("kissa", member.ap_id);
  expect(h.actions.removingMember()[member.ap_id]).toBe(true);
  h.actions.handleRemoveMember(member);
  h.actions.confirmMemberRemoval();
  expect(removeCommunityMember).toHaveBeenCalledTimes(1);
  h.setCommunity({ ...baseCommunity, name: "other", member_count: 0 });
  h.setMembers([owner, member]);
  pending.resolve();
  await settleActions();
  expect(h.members().map((m) => m.ap_id)).toEqual([owner.ap_id]);
  expect(h.community()?.member_count).toBe(0);
  expect(h.actions.removingMember()[member.ap_id]).toBe(false);
  h.dispose();
});

test("role and removal failures keep rows, set the existing errors, and unlock", async () => {
  updateCommunityMemberRole.mockImplementationOnce(async () => {
    throw new Error("role failed");
  });
  removeCommunityMember.mockImplementationOnce(async () => {
    throw new Error("remove failed");
  });
  const h = harness();
  const originalError = console.error;
  const logged: string[] = [];
  console.error = (message) => logged.push(String(message));
  try {
    h.actions.handleUpdateMemberRole(member, "moderator");
    await Promise.resolve();
    await Promise.resolve();
    expect(h.actions.memberActionError()).toBe("common.error");
    expect(h.actions.updatingMemberRole()[member.ap_id]).toBe(false);
    h.actions.handleRemoveMember(member);
    h.actions.confirmMemberRemoval();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.actions.memberActionError()).toBe("members.removeFailed");
    expect(h.actions.removingMember()[member.ap_id]).toBe(false);
    expect(h.members().map((m) => m.ap_id)).toEqual([
      owner.ap_id,
      member.ap_id,
    ]);
    expect(logged).toEqual([
      "Failed to update member role:",
      "Failed to remove member:",
    ]);
  } finally {
    console.error = originalError;
    h.dispose();
  }
});
