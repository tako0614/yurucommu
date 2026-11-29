import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { CommunityDetail, CommunityInvite } from "../../lib/api.ts";

const invite: CommunityInvite = {
  id: "invite-1",
  invited_ap_id: null,
  invited_by: {
    ap_id: "https://example.test/ap/users/you",
    username: "you@example.test",
    preferred_username: "you",
    name: "You",
  },
  created_at: "2026-07-05T01:00:00.000Z",
  expires_at: null,
  used_at: null,
  used_by_ap_id: null,
  is_valid: true,
} as CommunityInvite;

const fetchCommunityInvites = mock(async (_name: string) => [invite]);
const createCommunityInvite = mock(async (_name: string) => ({
  invite_id: "new-code",
  expires_at: null,
}));
const revokeCommunityInvite = mock(
  async (_name: string, _id: string): Promise<void> => {},
);
mock.module("../../lib/api.ts", () => ({
  fetchCommunityInvites,
  createCommunityInvite,
  revokeCommunityInvite,
}));

const { useCommunityInvites } = await import("./useCommunityInvites.ts");

const baseCommunity: CommunityDetail = {
  ap_id: "https://example.test/ap/groups/kissa",
  name: "kissa",
  display_name: "Kissa Builders",
  summary: "Coffee & build notes",
  icon_url: null,
  visibility: "public",
  join_policy: "invite",
  post_policy: "members",
  member_count: 2,
  post_count: 5,
  created_by: "https://example.test/ap/users/you",
  created_at: "2026-07-01T10:00:00.000Z",
  is_member: true,
  member_role: "owner",
};

afterEach(() => {
  fetchCommunityInvites.mockClear();
  fetchCommunityInvites.mockImplementation(async () => [invite]);
  createCommunityInvite.mockClear();
  createCommunityInvite.mockImplementation(async () => ({
    invite_id: "new-code",
    expires_at: null,
  }));
  revokeCommunityInvite.mockClear();
  revokeCommunityInvite.mockImplementation(async () => {});
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness() {
  return createRoot((dispose) => {
    const [community, setCommunity] = createSignal<CommunityDetail | null>(
      baseCommunity,
    );
    const [error, setError] = createSignal<string | null>(null);
    const invites = useCommunityInvites({
      community,
      setError,
      t: (key) => key,
    });
    return { dispose, community, setCommunity, error, invites };
  });
}

test("load keeps the original late result and separate code reset", async () => {
  const pending = deferred<CommunityInvite[]>();
  fetchCommunityInvites.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  const loading = h.invites.loadInvites("kissa");
  expect(h.invites.loadingInvites()).toBe(true);
  h.setCommunity({ ...baseCommunity, name: "other" });
  h.invites.clearInviteCodeForRouteChange();
  pending.resolve([invite]);
  await loading;
  expect(fetchCommunityInvites).toHaveBeenCalledWith("kissa");
  expect(h.invites.invites()).toEqual([invite]);
  expect(h.invites.loadingInvites()).toBe(false);
  h.invites.clearInvites();
  expect(h.invites.invites()).toEqual([]);
  h.dispose();
});

test("create locks duplicate taps, exposes code before refresh, and captures name", async () => {
  const pendingCreate = deferred<{ invite_id: string; expires_at: null }>();
  const pendingLoad = deferred<CommunityInvite[]>();
  createCommunityInvite.mockImplementationOnce(
    async () => pendingCreate.promise,
  );
  fetchCommunityInvites.mockImplementationOnce(async () => pendingLoad.promise);
  const h = harness();
  const first = h.invites.handleCreateInvite();
  const duplicate = h.invites.handleCreateInvite();
  expect(createCommunityInvite).toHaveBeenCalledTimes(1);
  expect(createCommunityInvite).toHaveBeenCalledWith("kissa");
  expect(h.invites.creatingInvite()).toBe(true);
  h.setCommunity({ ...baseCommunity, name: "other" });
  pendingCreate.resolve({ invite_id: "late-code", expires_at: null });
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(h.invites.inviteCode()).toBe("late-code");
  expect(fetchCommunityInvites).toHaveBeenCalledWith("kissa");
  expect(h.invites.loadingInvites()).toBe(true);
  expect(h.invites.creatingInvite()).toBe(true);
  pendingLoad.resolve([invite]);
  await Promise.all([first, duplicate]);
  expect(h.invites.creatingInvite()).toBe(false);
  expect(h.invites.invites()).toEqual([invite]);
  h.dispose();
});

test("revoke uses captured name and removes the matching current invite only", async () => {
  const pending = deferred<void>();
  revokeCommunityInvite.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  await h.invites.loadInvites("kissa");
  const first = h.invites.handleRevokeInvite(invite);
  const duplicate = h.invites.handleRevokeInvite(invite);
  expect(revokeCommunityInvite).toHaveBeenCalledTimes(1);
  expect(revokeCommunityInvite).toHaveBeenCalledWith("kissa", invite.id);
  expect(h.invites.revokingInvite()[invite.id]).toBe(true);
  h.setCommunity({ ...baseCommunity, name: "other" });
  pending.resolve();
  await Promise.all([first, duplicate]);
  expect(h.invites.invites()).toEqual([]);
  expect(h.invites.revokingInvite()[invite.id]).toBe(false);
  h.dispose();
});

test("load and revoke failures preserve list and existing error behavior", async () => {
  const h = harness();
  await h.invites.loadInvites("kissa");
  fetchCommunityInvites.mockImplementationOnce(async () => {
    throw new Error("load failed");
  });
  revokeCommunityInvite.mockImplementationOnce(async () => {
    throw new Error("revoke failed");
  });
  const originalError = console.error;
  const logged: string[] = [];
  console.error = (message) => logged.push(String(message));
  try {
    await h.invites.loadInvites("kissa");
    expect(h.invites.invites()).toEqual([invite]);
    expect(h.error()).toBeNull();
    await h.invites.handleRevokeInvite(invite);
    expect(h.invites.invites()).toEqual([invite]);
    expect(h.error()).toBe("members.revokeFailed");
    expect(h.invites.revokingInvite()[invite.id]).toBe(false);
    expect(logged).toEqual([
      "Failed to load invites:",
      "Failed to revoke invite:",
    ]);
  } finally {
    console.error = originalError;
    h.dispose();
  }
});
