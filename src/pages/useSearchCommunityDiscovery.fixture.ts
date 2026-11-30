import { afterEach, expect, mock, test } from "bun:test";
import { atom, createStore } from "jotai/vanilla";
import { createRoot, onCleanup } from "solid-js";
import type { CommunityDetail } from "../lib/api.ts";
import type { Actor } from "../types/index.ts";

const actorAtom = atom<Actor | null>(null);
const authSessionEpochAtom = atom(0);
const hostedUserAtom = atom<{ id: string } | null>(null);
const instancesLoadingAtom = atom(false);
const logoutBusyAtom = atom(false);
const selectedInstanceIdAtom = atom<string | null>(null);
mock.module("../atoms/auth.ts", () => ({
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  instancesLoadingAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
}));

let origin = "https://one.example";
let strategy = { mode: "self-hosted" };
const transport = {
  resolveUrl: (path: string) => `${origin}${path}`,
};
const fetchCommunities = mock(async (): Promise<CommunityDetail[]> => []);
const getYurucommuApiTransport = mock(() => transport);
const getAuthStrategy = mock(() => strategy);
mock.module("../lib/api.ts", () => ({
  fetchCommunities,
  getYurucommuApiTransport,
}));
mock.module("../lib/plugin.ts", () => ({
  getAuthStrategy,
  isDefaultSelfHostedAuthStrategy: () => true,
}));

const { useSearchCommunityDiscovery } =
  await import("./useSearchCommunityDiscovery.ts");

afterEach(() => {
  fetchCommunities.mockClear();
  fetchCommunities.mockImplementation(async () => []);
  getYurucommuApiTransport.mockClear();
  getAuthStrategy.mockClear();
  origin = "https://one.example";
  strategy = { mode: "self-hosted" };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

function community(name: string): CommunityDetail {
  return {
    ap_id: `https://one.example/ap/groups/${name}`,
    name,
    display_name: name,
    summary: null,
    icon_url: null,
    visibility: "public",
    join_policy: "open",
    post_policy: "members",
    member_count: 1,
    post_count: 0,
    created_by: "https://one.example/ap/users/owner",
    created_at: "2026-11-30T00:00:00.000Z",
    is_member: false,
    member_role: null,
  } as CommunityDetail;
}

function harness() {
  const store = createStore();
  store.set(actorAtom, { ap_id: "actor:a" } as Actor);
  store.set(selectedInstanceIdAtom, "instance:a");
  store.set(instancesLoadingAtom, false);
  store.set(logoutBusyAtom, false);
  return createRoot((dispose) => {
    let mounted = true;
    const discovery = useSearchCommunityDiscovery({
      store,
      isMounted: () => mounted,
      t: (key) => key,
    });
    onCleanup(() => {
      mounted = false;
      discovery.invalidateDiscoverRead();
    });
    return { dispose, store, discovery };
  });
}

test("current discovery read publishes the API list and clears its error", async () => {
  const h = harness();
  const rows = [community("kissa")];
  fetchCommunities.mockImplementationOnce(async () => rows);
  h.discovery.refreshDiscoverCommunities();
  await flush();
  expect(fetchCommunities).toHaveBeenCalledTimes(1);
  expect(h.discovery.communities()).toEqual(rows);
  expect(h.discovery.communitiesError()).toBeNull();
  h.dispose();
});

test("stale transport result cannot replace the latest discovery list", async () => {
  const h = harness();
  const stale = deferred<CommunityDetail[]>();
  const latest = [community("latest")];
  fetchCommunities.mockImplementationOnce(() => stale.promise);
  fetchCommunities.mockImplementationOnce(async () => latest);
  h.discovery.refreshDiscoverCommunities();
  origin = "https://two.example";
  h.discovery.refreshDiscoverCommunities();
  await flush();
  stale.resolve([community("stale")]);
  await flush();
  expect(h.discovery.communities()).toEqual(latest);
  expect(h.discovery.communitiesError()).toBeNull();
  h.dispose();
});

test("scope change retires the previous read before its result can publish", async () => {
  const h = harness();
  const stale = deferred<CommunityDetail[]>();
  const latest = [community("actor-b")];
  fetchCommunities.mockImplementationOnce(() => stale.promise);
  fetchCommunities.mockImplementationOnce(async () => latest);
  h.discovery.refreshDiscoverCommunities();
  h.store.set(actorAtom, { ap_id: "actor:b" } as Actor);
  h.discovery.invalidateDiscoverRead();
  h.discovery.refreshDiscoverCommunities();
  await flush();
  stale.resolve([community("actor-a")]);
  await flush();
  expect(h.discovery.communities()).toEqual(latest);
  h.dispose();
});

test("selection loading suppresses stale failure and preserves existing rows", async () => {
  const h = harness();
  const rows = [community("current")];
  h.discovery.setCommunities(rows);
  const stale = deferred<CommunityDetail[]>();
  fetchCommunities.mockImplementationOnce(() => stale.promise);
  const log = mock(() => {});
  const originalError = console.error;
  console.error = log;
  try {
    h.discovery.refreshDiscoverCommunities();
    h.store.set(instancesLoadingAtom, true);
    stale.reject(new Error("retired read"));
    await flush();
    expect(h.discovery.communities()).toEqual(rows);
    expect(h.discovery.communitiesError()).toBeNull();
    expect(log).toHaveBeenCalledTimes(0);
  } finally {
    console.error = originalError;
    h.dispose();
  }
});

test("current read failure is reported and cleanup fences pending results", async () => {
  const h = harness();
  const log = mock(() => {});
  const originalError = console.error;
  console.error = log;
  let disposed = false;
  try {
    fetchCommunities.mockImplementationOnce(async () => {
      throw new Error("current failure");
    });
    h.discovery.refreshDiscoverCommunities();
    await flush();
    expect(h.discovery.communitiesError()).toBe("common.loadFailed");
    expect(log).toHaveBeenCalledTimes(1);

    const pending = deferred<CommunityDetail[]>();
    fetchCommunities.mockImplementationOnce(() => pending.promise);
    h.discovery.clearDiscoverCommunities();
    h.discovery.refreshDiscoverCommunities();
    h.dispose();
    disposed = true;
    pending.resolve([community("after-cleanup")]);
    await flush();
    expect(h.discovery.communities()).toEqual([]);
  } finally {
    console.error = originalError;
    if (!disposed) h.dispose();
  }
});
