import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type {
  CommunityDetail,
  CommunityJoinRequest,
  CommunityMember,
} from "../../lib/api.ts";
import type { Toast } from "../../atoms/toast.ts";

const request: CommunityJoinRequest = {
  ap_id: "https://example.test/ap/users/mio",
  name: "Mio",
  preferred_username: "mio",
  username: "mio@example.test",
  icon_url: null,
  created_at: "2026-07-05T02:10:00.000Z",
} as CommunityJoinRequest;
const member: CommunityMember = {
  ap_id: "https://example.test/ap/users/you",
  name: "You",
  preferred_username: "you",
  username: "you@example.test",
  role: "owner",
} as CommunityMember;
const baseCommunity: CommunityDetail = {
  ap_id: "https://example.test/ap/groups/kissa",
  name: "kissa",
  display_name: "Kissa Builders",
  summary: "Coffee & build notes",
  icon_url: null,
  visibility: "public",
  join_policy: "approval",
  post_policy: "members",
  member_count: 1,
  post_count: 5,
  created_by: member.ap_id,
  created_at: "2026-07-01T10:00:00.000Z",
  is_member: true,
  member_role: "owner",
};

const fetchCommunityJoinRequests = mock(async (_name: string) => [request]);
const acceptCommunityJoinRequest = mock(
  async (_name: string, _apId: string): Promise<void> => {},
);
const rejectCommunityJoinRequest = mock(
  async (_name: string, _apId: string): Promise<void> => {},
);
const fetchCommunityMembers = mock(async (_name: string) => [member]);
mock.module("../../lib/api.ts", () => ({
  fetchCommunityJoinRequests,
  acceptCommunityJoinRequest,
  rejectCommunityJoinRequest,
  fetchCommunityMembers,
}));

const { useCommunityJoinRequests } =
  await import("./useCommunityJoinRequests.ts");

afterEach(() => {
  fetchCommunityJoinRequests.mockClear();
  fetchCommunityJoinRequests.mockImplementation(async () => [request]);
  acceptCommunityJoinRequest.mockClear();
  acceptCommunityJoinRequest.mockImplementation(async () => {});
  rejectCommunityJoinRequest.mockClear();
  rejectCommunityJoinRequest.mockImplementation(async () => {});
  fetchCommunityMembers.mockClear();
  fetchCommunityMembers.mockImplementation(async () => [member]);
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
    const [members, setMembers] = createSignal<CommunityMember[]>([member]);
    const [toasts, setToasts] = createSignal<Toast[]>([]);
    const actions = useCommunityJoinRequests({
      community,
      setCommunity,
      setMembers,
      writeToast: setToasts,
      t: (key) => key,
    });
    return {
      dispose,
      community,
      setCommunity,
      members,
      toasts,
      actions,
    };
  });
}

test("load checks route generation after fetch and clears loading even when stale", async () => {
  const h = harness();
  const pending = deferred<CommunityJoinRequest[]>();
  fetchCommunityJoinRequests.mockImplementationOnce(
    async () => pending.promise,
  );
  const oldLoad = h.actions.loadJoinRequests("kissa", () => false);
  expect(h.actions.loadingRequests()).toBe(true);
  pending.resolve([request]);
  expect(await oldLoad).toBe(false);
  expect(h.actions.joinRequests()).toEqual([]);
  expect(h.actions.loadingRequests()).toBe(false);
  expect(fetchCommunityJoinRequests).toHaveBeenCalledWith("kissa");
  expect(await h.actions.loadJoinRequests("other", () => true)).toBe(true);
  expect(h.actions.joinRequests()).toEqual([request]);
  h.actions.clearJoinRequests();
  expect(h.actions.joinRequests()).toEqual([]);
  h.dispose();
});

test("accept keeps confirmation, lock, request removal, member refresh and count order", async () => {
  const h = harness();
  const otherRequest = {
    ...request,
    ap_id: "https://example.test/ap/users/ren",
  };
  fetchCommunityJoinRequests.mockImplementationOnce(async () => [
    request,
    otherRequest,
  ]);
  await h.actions.loadJoinRequests("kissa", () => true);
  const pendingMembers = deferred<CommunityMember[]>();
  fetchCommunityMembers.mockImplementationOnce(
    async () => pendingMembers.promise,
  );
  h.actions.handleAcceptRequest(request);
  expect(h.actions.pendingRequest()).toEqual({ request, action: "accept" });
  expect(acceptCommunityJoinRequest).toHaveBeenCalledTimes(0);
  const accepted = h.actions.confirmRequest();
  expect(h.actions.pendingRequest()).toBeNull();
  expect(acceptCommunityJoinRequest).toHaveBeenCalledWith(
    "kissa",
    request.ap_id,
  );
  expect(h.actions.requestAction()[request.ap_id]).toBe(true);
  await h.actions.confirmRequest();
  expect(acceptCommunityJoinRequest).toHaveBeenCalledTimes(1);
  h.actions.handleAcceptRequest(request);
  h.actions.handleRejectRequest(request);
  expect(h.actions.pendingRequest()).toBeNull();
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(h.actions.joinRequests()).toEqual([otherRequest]);
  expect(fetchCommunityMembers).toHaveBeenCalledWith("kissa");
  expect(h.members()).toEqual([member]);
  expect(h.community()?.member_count).toBe(1);
  expect(h.toasts()).toEqual([]);

  h.actions.handleRejectRequest(otherRequest);
  await h.actions.confirmRequest();
  expect(rejectCommunityJoinRequest).toHaveBeenCalledWith(
    "kissa",
    otherRequest.ap_id,
  );
  expect(h.actions.joinRequests()).toEqual([]);
  expect(h.actions.requestAction()[request.ap_id]).toBe(true);
  expect(h.actions.requestAction()[otherRequest.ap_id]).toBe(false);
  expect(h.toasts().at(-1)).toMatchObject({
    message: "feedback.requestRejected",
    kind: "success",
  });
  expect(fetchCommunityMembers).toHaveBeenCalledTimes(1);

  h.setCommunity({ ...baseCommunity, name: "other", member_count: 9 });
  pendingMembers.resolve([member, { ...member, ap_id: request.ap_id }]);
  await accepted;
  expect(h.members().map((m) => m.ap_id)).toEqual([
    member.ap_id,
    request.ap_id,
  ]);
  expect(h.community()?.member_count).toBe(10);
  expect(h.toasts().at(-1)).toMatchObject({
    message: "feedback.requestApproved",
    kind: "success",
  });
  expect(h.actions.requestAction()[request.ap_id]).toBe(false);
  h.dispose();
});

test("reject confirmation, cancel and late settlement preserve request behavior", async () => {
  const h = harness();
  await h.actions.loadJoinRequests("kissa", () => true);
  h.actions.handleRejectRequest(request);
  h.actions.cancelRequest();
  expect(rejectCommunityJoinRequest).toHaveBeenCalledTimes(0);
  const pending = deferred<void>();
  rejectCommunityJoinRequest.mockImplementationOnce(
    async () => pending.promise,
  );
  h.actions.handleRejectRequest(request);
  const rejected = h.actions.confirmRequest();
  expect(rejectCommunityJoinRequest).toHaveBeenCalledWith(
    "kissa",
    request.ap_id,
  );
  expect(h.actions.requestAction()[request.ap_id]).toBe(true);
  h.setCommunity({ ...baseCommunity, name: "other" });
  pending.resolve();
  await rejected;
  expect(h.actions.joinRequests()).toEqual([]);
  expect(h.toasts().at(-1)).toMatchObject({
    message: "feedback.requestRejected",
    kind: "success",
  });
  expect(h.actions.requestAction()[request.ap_id]).toBe(false);
  h.dispose();
});

test("approval failure preserves the dispatch and member-refresh boundaries", async () => {
  const h = harness();
  await h.actions.loadJoinRequests("kissa", () => true);
  acceptCommunityJoinRequest.mockImplementationOnce(async () => {
    throw new Error("accept failed");
  });
  const originalError = console.error;
  const logged: string[] = [];
  console.error = (message) => logged.push(String(message));
  try {
    h.actions.handleAcceptRequest(request);
    await h.actions.confirmRequest();
    expect(h.actions.joinRequests()).toEqual([request]);
    expect(fetchCommunityMembers).toHaveBeenCalledTimes(0);
    expect(h.community()?.member_count).toBe(1);
    expect(h.toasts().at(-1)).toMatchObject({
      message: "feedback.actionFailed",
      kind: "error",
    });
    expect(h.actions.requestAction()[request.ap_id]).toBe(false);
    expect(logged).toEqual(["Failed to accept join request:"]);

    fetchCommunityMembers.mockImplementationOnce(async () => {
      throw new Error("member refresh failed");
    });
    h.actions.handleAcceptRequest(request);
    await h.actions.confirmRequest();
    expect(acceptCommunityJoinRequest).toHaveBeenCalledTimes(2);
    expect(fetchCommunityMembers).toHaveBeenCalledTimes(1);
    expect(h.actions.joinRequests()).toEqual([]);
    expect(h.members()).toEqual([member]);
    expect(h.community()?.member_count).toBe(1);
    expect(h.toasts().map((toast) => toast.message)).toEqual([
      "feedback.actionFailed",
      "feedback.actionFailed",
    ]);
    expect(h.actions.requestAction()[request.ap_id]).toBe(false);
    expect(logged).toEqual([
      "Failed to accept join request:",
      "Failed to accept join request:",
    ]);
  } finally {
    console.error = originalError;
    h.dispose();
  }
});
