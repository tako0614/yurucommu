import { assertEquals } from "#test/assert";
import { test } from "bun:test";
import { clearYurucommuFrontendPlugin } from "../plugin.ts";
import { fetchNotifications } from "../api.ts";

function makeNotification(id: string) {
  return {
    id,
    type: "like",
    actor: {
      ap_id: "https://example.com/ap/users/alice",
      username: "alice@example.com",
      preferred_username: "alice",
      name: "Alice",
      icon_url: null,
    },
    object_ap_id: null,
    read: false,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

async function withMockFetch<T>(
  responseBody: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  clearYurucommuFrontendPlugin();
  globalThis.fetch = ((_input: RequestInfo | URL) =>
    Promise.resolve(
      new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    )) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
    clearYurucommuFrontendPlugin();
  }
}

// Regression: the notifications "load older" affordance depends on the client
// surfacing the server's `has_more` (it was previously discarded).
test("fetchNotifications surfaces has_more as hasMore and maps notifications", async () => {
  const result = await withMockFetch(
    { notifications: [makeNotification("n1")], has_more: true },
    () => fetchNotifications({ limit: 20 }),
  );

  assertEquals(
    result.notifications.map((n) => n.id),
    ["n1"],
  );
  assertEquals(result.hasMore, true);
});

test("fetchNotifications defaults hasMore to false when the server omits it", async () => {
  const result = await withMockFetch({ notifications: [] }, () =>
    fetchNotifications({ limit: 20 }),
  );

  assertEquals(result.notifications, []);
  assertEquals(result.hasMore, false);
});

test("fetchNotifications normalizes declared and legacy targets for every row", async () => {
  const seed = makeNotification("notification");
  const actorId = seed.actor.ap_id;
  const postId = "https://example.com/ap/posts/one";
  const storyId = "https://example.com/ap/stories/one";
  const postPath = `/post/${encodeURIComponent(postId)}`;
  const profilePath = `/profile/${encodeURIComponent(actorId)}`;
  const cases = [
    {
      id: "declared-post",
      wire: {
        object_ap_id: storyId,
        target_kind: "post",
        target_id: postId,
        target_url: `${postPath}?from=inbox#reply`,
      },
      target: ["post", postId, `${postPath}?from=inbox#reply`],
    },
    {
      id: "declared-story",
      wire: { target_kind: "story", target_url: "/?story=declared" },
      target: ["story", null, "/?story=declared"],
    },
    {
      id: "declared-inbox",
      wire: { target_kind: "notifications", target_url: "/notifications" },
      target: ["notifications", null, "/notifications"],
    },
    {
      id: "extra-declared-kind",
      wire: { target_kind: "community", target_url: "/communities/books" },
      target: ["community", null, "/communities/books"],
    },
    {
      id: "missing-declared-kind",
      wire: { target_url: "/profile/alice", object_ap_id: postId },
      target: ["post", postId, postPath],
    },
    {
      id: "absolute-url",
      wire: {
        target_kind: "post",
        target_url: "https://example.invalid/post/one",
        object_ap_id: postId,
      },
      target: ["post", postId, postPath],
    },
    {
      id: "scheme-relative-url",
      wire: { target_kind: "post", target_url: "//example.invalid/post/one" },
      target: ["notifications", null, "/notifications"],
    },
    {
      id: "backslash-in-path",
      wire: {
        target_kind: "post",
        target_url: "/post\\one",
        object_ap_id: postId,
      },
      target: ["post", postId, postPath],
    },
    {
      id: "control-character-in-path",
      wire: {
        target_kind: "post",
        target_url: "/post/one\n",
        object_ap_id: postId,
      },
      target: ["post", postId, postPath],
    },
    {
      id: "legacy-story",
      wire: { object_ap_id: storyId },
      target: ["story", storyId, `/?story=${encodeURIComponent(storyId)}`],
    },
    {
      id: "legacy-follow",
      wire: { type: "follow", object_ap_id: storyId },
      target: ["profile", actorId, profilePath],
    },
    {
      id: "legacy-follow-request",
      wire: { type: "follow_request" },
      target: ["profile", actorId, profilePath],
    },
    {
      id: "null-target-without-object",
      wire: { type: "mention", target_url: null },
      target: ["notifications", null, "/notifications"],
    },
    {
      id: "unknown-type-with-object",
      wire: { type: "future_event", object_ap_id: postId },
      target: ["post", postId, postPath],
    },
    {
      id: "unknown-type-without-object",
      wire: { type: "future_event" },
      target: ["notifications", null, "/notifications"],
    },
  ];

  const { notifications } = await withMockFetch(
    { notifications: cases.map(({ id, wire }) => ({ ...seed, id, ...wire })) },
    () => fetchNotifications({ before: "older-cursor", archived: true }),
  );
  assertEquals(
    notifications.map(({ id, type, target_kind, target_id, target_url }) => [
      id,
      type,
      target_kind,
      target_id,
      target_url,
    ]),
    cases.map(({ id, wire, target }) => [
      id,
      wire.type ?? seed.type,
      ...target,
    ]),
  );
});
