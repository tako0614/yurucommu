import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { CommunityDetail, CommunityMember } from "../../lib/api.ts";

const owner = "https://example.test/ap/users/owner";
const moderatorCommunity: CommunityDetail = {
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
  created_by: owner,
  created_at: "2026-07-01T10:00:00.000Z",
  is_member: true,
  member_role: "moderator",
};
const member: CommunityMember = {
  ap_id: owner,
  name: "Owner",
  preferred_username: "owner",
  username: "owner@example.test",
  role: "owner",
} as CommunityMember;

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const fetchCommunity = mock(async (_name: string) => moderatorCommunity);
const fetchCommunityMembers = mock(async (_name: string) => [member]);
mock.module("../../lib/api.ts", () => ({
  ApiError,
  fetchCommunity,
  fetchCommunityMembers,
}));

const { useCommunityProfileData } =
  await import("./useCommunityProfileData.ts");

afterEach(() => {
  fetchCommunity.mockClear();
  fetchCommunity.mockImplementation(async () => moderatorCommunity);
  fetchCommunityMembers.mockClear();
  fetchCommunityMembers.mockImplementation(async () => [member]);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function harness(
  options: {
    loadJoinRequests?: (
      name: string,
      isCurrentLoad: () => boolean,
    ) => Promise<boolean>;
    events?: string[];
  } = {},
) {
  return createRoot((dispose) => {
    const [name, setName] = createSignal<string | undefined>("kissa");
    const [community, setCommunity] = createSignal<CommunityDetail | null>(
      null,
    );
    const [members, setMembers] = createSignal<CommunityMember[]>([]);
    const [loading, setLoading] = createSignal(true);
    const [error, setError] = createSignal<string | null>(null);
    const [joinRequests, setJoinRequests] = createSignal<string[]>(["old"]);
    const [invites, setInvites] = createSignal<string[]>(["old"]);
    const events = options.events ?? [];
    const loadJoinRequests =
      options.loadJoinRequests ??
      (async (loadName: string, isCurrentLoad: () => boolean) => {
        events.push(`join:${loadName}`);
        return isCurrentLoad();
      });
    const loader = useCommunityProfileData({
      name,
      community,
      setCommunity,
      setMembers,
      setLoading,
      setError,
      loadJoinRequests,
      clearJoinRequests: () => {
        events.push("clear-join");
        setJoinRequests([]);
      },
      loadInvites: async (loadName) => {
        events.push(`invites:${loadName}`);
        setInvites([loadName]);
      },
      clearInvites: () => {
        events.push("clear-invites");
        setInvites([]);
      },
      t: (key) => key,
    });
    return {
      dispose,
      name,
      setName,
      community,
      setCommunity,
      members,
      loading,
      error,
      joinRequests,
      invites,
      events,
      loader,
    };
  });
}

test("moderator invite read keeps the sequential caller order", async () => {
  const events: string[] = [];
  fetchCommunity.mockImplementationOnce(async (name) => {
    events.push(`community:${name}`);
    return moderatorCommunity;
  });
  fetchCommunityMembers.mockImplementationOnce(async (name) => {
    events.push(`members:${name}`);
    return [member];
  });
  const h = harness({
    events,
    loadJoinRequests: async (name, isCurrentLoad) => {
      events.push(`join:${name}:${isCurrentLoad()}`);
      return isCurrentLoad();
    },
  });
  const load = h.loader.loadCommunity();
  await load;
  expect(events).toEqual([
    "community:kissa",
    "members:kissa",
    "join:kissa:true",
    "invites:kissa",
  ]);
  expect(h.community()).toBe(moderatorCommunity);
  expect(h.members()).toEqual([member]);
  expect(h.loading()).toBe(false);
  h.dispose();
});

test("non-manager read clears management data and skips management requests", async () => {
  fetchCommunity.mockImplementationOnce(async () => ({
    ...moderatorCommunity,
    member_role: "member",
  }));
  const h = harness();
  await h.loader.loadCommunity();
  expect(h.events).toEqual(["clear-join", "clear-invites"]);
  expect(h.joinRequests()).toEqual([]);
  expect(h.invites()).toEqual([]);
  h.dispose();
});

test("owner approval read loads requests and clears invite data", async () => {
  fetchCommunity.mockImplementationOnce(async () => ({
    ...moderatorCommunity,
    join_policy: "approval",
    member_role: "owner",
  }));
  const h = harness();
  await h.loader.loadCommunity();
  expect(h.events).toEqual(["join:kissa", "clear-invites"]);
  expect(h.invites()).toEqual([]);
  h.dispose();
});

test("a late route read cannot overwrite the newer community", async () => {
  const oldCommunity = deferred<CommunityDetail>();
  fetchCommunity.mockImplementation((name) =>
    name === "old" ? oldCommunity.promise : Promise.resolve(moderatorCommunity),
  );
  const h = harness();
  h.setName("old");
  const oldLoad = h.loader.loadCommunity();
  h.setName("kissa");
  const currentLoad = h.loader.loadCommunity();
  await currentLoad;
  oldCommunity.resolve({ ...moderatorCommunity, name: "old" });
  await oldLoad;
  expect(h.community()).toBe(moderatorCommunity);
  expect(fetchCommunityMembers).toHaveBeenCalledTimes(1);
  h.dispose();
});

test("a stale moderator request suppresses the later invite read", async () => {
  const pendingRequests = deferred<boolean>();
  const started = deferred<void>();
  const h = harness({
    loadJoinRequests: async (name, isCurrentLoad) => {
      if (name === "kissa") {
        expect(isCurrentLoad()).toBe(true);
        started.resolve();
        return pendingRequests.promise;
      }
      return isCurrentLoad();
    },
  });
  const oldLoad = h.loader.loadCommunity();
  await started.promise;
  h.setName("next");
  await h.loader.loadCommunity();
  pendingRequests.resolve(false);
  await oldLoad;
  expect(h.events).toEqual(["invites:next"]);
  h.dispose();
});

test("404 stays not-found while other failures set the translated error", async () => {
  const h = harness();
  const log = mock(() => {});
  const originalError = console.error;
  console.error = log;
  try {
    fetchCommunity.mockImplementationOnce(async () => {
      throw new ApiError(404, "missing");
    });
    await h.loader.loadCommunity();
    expect(h.error()).toBeNull();
    expect(h.loading()).toBe(false);

    fetchCommunity.mockImplementationOnce(async () => {
      throw new ApiError(500, "failed");
    });
    await h.loader.loadCommunity();
    expect(h.error()).toBe("common.error");
    expect(h.loading()).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
  } finally {
    console.error = originalError;
    h.dispose();
  }
});
