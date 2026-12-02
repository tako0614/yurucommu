import { expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
import { createComponent, createRoot } from "solid-js";
import { Provider } from "solid-jotai";
import type { Actor } from "../types/index.ts";

const origin = "https://timeline-fixture.invalid";
const actor: Actor = {
  ap_id: `${origin}/ap/users/owner`,
  username: "owner",
  preferred_username: "owner",
  name: "Owner",
  summary: null,
  icon_url: null,
  header_url: null,
  follower_count: 0,
  following_count: 0,
  post_count: 0,
  created_at: "2026-11-30T09:00:00Z",
};

function timelinePage(items: string[], cursor: string | null = null) {
  return Response.json({
    posts: items.map((content) => ({
      ap_id: `${origin}/ap/objects/${content}`,
      author: actor,
      content,
      published: "2026-11-30T09:00:00Z",
    })),
    next_cursor: cursor,
    has_more: cursor !== null,
  });
}

async function until(predicate: () => boolean) {
  for (let step = 0; step < 120; step++) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Home feed did not reach the expected state");
}

test("Home reads and commands follow the selected feed and keep request ownership across switches", async () => {
  const wire: string[] = [];
  const requests: { url: string; respond: (response: Response) => void }[] = [];
  const frames: FrameRequestCallback[] = [];
  const communities = Promise.withResolvers<Response>();
  Object.defineProperties(globalThis, {
    document: { value: Object.assign(new EventTarget(), { hidden: true }) },
    localStorage: { value: { getItem: () => null } },
    navigator: { value: { language: "en-US" } },
    requestAnimationFrame: {
      value: (callback: FrameRequestCallback) => frames.push(callback),
    },
  });
  Object.defineProperty(globalThis, "fetch", {
    value: async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        origin,
      );
      expect(url.origin).toBe(origin);
      const method =
        options?.method ?? (input instanceof Request ? input.method : "GET");
      expect(method).toBe("GET");
      const path = url.pathname + url.search;
      wire.push(path);
      if (url.pathname === "/api/communities") return communities.promise;
      if (url.pathname === "/api/stories")
        return Response.json({ actor_stories: [] });
      expect(["/api/timeline", "/api/timeline/following"]).toContain(
        url.pathname,
      );
      return new Promise<Response>((respond) =>
        requests.push({ url: path, respond }),
      );
    },
  });

  const { actorAtom } = await import("../atoms/auth.ts");
  const { homeFeedCache } = await import("../atoms/feed-cache.ts");
  const { inhabitedScopeAtom } = await import("../atoms/scope.ts");
  const { useTimelineState } = await import("./useTimelineState.ts");
  const store = createStore();
  store.set(actorAtom, actor);
  const scroll = { scrollTop: 0 } as HTMLDivElement;
  let dispose!: () => void;
  let state!: ReturnType<typeof useTimelineState>;
  const Mount = () => {
    state = useTimelineState();
    state.scrollContainerRef = scroll;
    return null;
  };
  createRoot((release) => {
    dispose = release;
    createComponent(Provider, {
      store,
      get children() {
        return createComponent(Mount, {});
      },
    });
  });

  const contents = () => state.posts().map(({ content }) => content);
  let observedRequests = 0;
  const nextFeed = async (expected: string) => {
    await until(() => requests.length > observedRequests);
    const request = requests[observedRequests++]!;
    expect(request.url).toBe(expected);
    return request.respond;
  };

  try {
    const first = await nextFeed("/api/timeline?limit=20");
    expect(wire).toEqual([
      "/api/communities",
      "/api/timeline?limit=20",
      "/api/stories",
    ]);
    expect(state.feedTab()).toBe("all");
    expect(state.loading()).toBe(true);
    first(timelinePage(["all-head"], "all-before"));
    await until(() => !state.loading());
    expect(contents()).toEqual(["all-head"]);
    expect(state.hasMore()).toBe(true);

    scroll.scrollTop = 39;
    state.setFeedTab("following");
    const following = await nextFeed("/api/timeline/following?limit=20");
    expect(store.get(homeFeedCache.all.scrollTopAtom)).toBe(39);
    expect(scroll.scrollTop).toBe(0);
    expect(state.feedTab()).toBe("following");
    expect(state.loading()).toBe(true);
    following(timelinePage(["following-head"], "following-before"));
    await until(() => !state.loading());
    const paging = state.loadMore();
    const page = await nextFeed(
      "/api/timeline/following?limit=20&before=following-before",
    );
    expect(state.loadingMore()).toBe(true);
    page(timelinePage(["following-tail"]));
    await paging;
    expect(state.loadingMore()).toBe(false);
    expect(state.hasMore()).toBe(false);
    expect(contents()).toEqual(["following-head", "following-tail"]);

    const retry = state.reload();
    const failure = await nextFeed("/api/timeline/following?limit=20");
    scroll.scrollTop = 73;
    state.setFeedTab("all");
    expect(store.get(homeFeedCache.following.scrollTopAtom)).toBe(73);
    expect(scroll.scrollTop).toBe(73);
    expect(frames.length).toBe(1);
    frames.shift()?.(0);
    expect(scroll.scrollTop).toBe(39);
    expect(state.hasMore()).toBe(true);
    expect(contents()).toEqual(["all-head"]);
    failure(new Response("offline", { status: 503 }));
    await retry;
    expect(state.loadError()).toBeNull();
    expect(requests).toHaveLength(observedRequests);

    state.setFeedTab("following");
    expect(state.loadError()).toBeTruthy();
    expect(contents()).toEqual(["following-head", "following-tail"]);
    expect(requests).toHaveLength(observedRequests);
    frames.shift()?.(0);
    expect(scroll.scrollTop).toBe(73);

    const community = `${origin}/ap/communities/fixture`;
    store.set(inhabitedScopeAtom, {
      kind: "community",
      ap_id: community,
      name: "fixture",
      display_name: "Fixture",
      member_role: "member",
    });
    const scoped = await nextFeed(
      `/api/timeline?limit=20&community=${encodeURIComponent(community)}`,
    );
    expect(wire.at(-1)).toBe(
      `/api/stories?community=${encodeURIComponent(community)}`,
    );
    expect(state.feedTab()).toBe("all");
    expect(state.loadError()).toBeNull();
    expect(contents()).toEqual([]);
    expect(state.loading()).toBe(true);
    scoped(timelinePage(["community-head"]));
    await until(() => !state.loading());
    expect(contents()).toEqual(["community-head"]);
    expect(state.hasMore()).toBe(false);

    // Keep an explicit stale-tab reload on its requested feed even when the
    // community scope makes the unified feed the only effective view.
    store.set(homeFeedCache.following.loadedAtAtom, null);
    state.setFeedTab("following");
    const explicitlyRequested = await nextFeed(
      "/api/timeline/following?limit=20",
    );
    expect(state.feedTab()).toBe("all");
    expect(contents()).toEqual(["community-head"]);
    explicitlyRequested(timelinePage(["following-reloaded"]));
    await until(
      () =>
        store.get(homeFeedCache.following.postsAtom)[0]?.content ===
        "following-reloaded",
    );
    expect(contents()).toEqual(["community-head"]);
  } finally {
    dispose();
    communities.resolve(Response.json({ communities: [] }));
    for (const request of requests) request.respond(timelinePage([]));
  }
});
