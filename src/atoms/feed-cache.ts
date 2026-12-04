import {
  atom,
  type Getter,
  type Setter,
  type PrimitiveAtom,
  type SetStateAction,
} from "jotai/vanilla";
import {
  applyPostEdit,
  preserveNewerPostEdit,
  type PostEditResult,
} from "../lib/post-edit-projection.ts";
import type { TimelinePage } from "../lib/api.ts";
import { feedItemKey, type Post, type PostWithRepost } from "../types/index.ts";
import { reconcileBookmarkRead, type BookmarkRead } from "./bookmark-reads.ts";
import type { PostVisibility } from "./post-draft.ts";
import { identityScopedAtom } from "./identity-scoped-state.ts";
import { scopeQueryAtom } from "./scope.ts";

// Ceiling on the in-memory infinite-scroll feed (auto-loaded on scroll). Keeps
// the live <For> DOM + memory bounded; older posts drop out of the window and
// re-load on a fresh scroll/reload.
export const MAX_TIMELINE_POSTS = 300;

// --- Post state ---
// A successful DELETE establishes a fact about a globally unique canonical AP
// object, including its boost entries. Retain only IDs in this Jotai store for
// its lifetime (no TTL/LRU or storage): delayed reads/ACKs must not undo that
// fact. Persona/scope switches do not create a new object with the same ID.
// A page reload creates a fresh store and relies on the server's durable state.
export const deletedTimelinePostIdsAtom = atom<ReadonlySet<string>>(
  new Set<string>(),
);
function createFeedPostsAtom() {
  const rows = identityScopedAtom<Post[]>([]);
  return atom(
    (get) => get(rows),
    (get, set, update: SetStateAction<Post[]>) => {
      const next = typeof update === "function" ? update(get(rows)) : update;
      const deleted = get(deletedTimelinePostIdsAtom);
      set(
        rows,
        deleted.size === 0
          ? next
          : next.filter((post) => !deleted.has(post.ap_id)),
      );
    },
  );
}
// All writes pass through this boundary: full/older/head reads, pending apply,
// composer ACKs and page-level updater functions. Filter at commit time, while
// keeping the server's original cursor/hasMore and unrelated rows.
export const timelinePostsAtom = createFeedPostsAtom();
export const timelineLoadingAtom = identityScopedAtom(true);
export const timelineLoadingMoreAtom = identityScopedAtom(false);
export const timelineHasMoreAtom = identityScopedAtom(true);
// Server-issued composite cursor (`published apId`) for the next older page.
// loadMore echoes this back as `before`; a post's ap_id must NOT be used (it
// decodes as a legacy published-only cursor that matches every row → the feed
// re-serves page 1 forever). Reset on every full reload.
export const timelineCursorAtom = identityScopedAtom<string | null>(null);
// Timestamp of the last successful full timeline load. A home re-mount (e.g.
// back from a post detail) skips the head refetch while the in-memory feed is
// still fresh, so loaded pages and the reading position survive the round trip
// instead of resetting to page 1.
export const timelineLoadedAtAtom = identityScopedAtom<number | null>(null);
// Scroll offset of the home feed's scroll container, captured on unmount and
// restored on the next mount when the fresh in-memory feed is reused.
export const timelineScrollTopAtom = identityScopedAtom(0);
// Primary-load failure (shown inline with a Retry button).
export const timelineLoadErrorAtom = identityScopedAtom<string | null>(null);

// --- Following feed state ---
//
// The following tab keeps its OWN page/cursor/scroll state (mirroring the
// unified atoms above) so switching tabs never resets the other tab's loaded
// pages or reading position, and the unified feed's 60s freshness-reuse
// semantics stay untouched.
export const followingPostsAtom = createFeedPostsAtom();
export const followingLoadingAtom = identityScopedAtom(true);
export const followingLoadingMoreAtom = identityScopedAtom(false);
export const followingHasMoreAtom = identityScopedAtom(true);
// Server-issued composite cursor — same semantics as timelineCursorAtom.
export const followingCursorAtom = identityScopedAtom<string | null>(null);
// Freshness timestamp — same reuse semantics as timelineLoadedAtAtom.
export const followingLoadedAtAtom = identityScopedAtom<number | null>(null);
// Reading position of the following tab, captured on tab switch / unmount.
export const followingScrollTopAtom = identityScopedAtom(0);
export const followingLoadErrorAtom = identityScopedAtom<string | null>(null);

// --- New-posts indicator ---
// Posts fetched from the timeline head that are newer than what is currently
// displayed. They are staged here (not prepended automatically) so the user
// keeps their scroll position; a pill surfaces the count and prepends on click.
export const pendingNewPostsAtom = createFeedPostsAtom();

type UpdateFeedPosts = (posts: Post[]) => Post[];

function updateAllFeedPosts(set: Setter, update: UpdateFeedPosts): void {
  set(timelinePostsAtom, update);
  set(followingPostsAtom, update);
  set(pendingNewPostsAtom, update);
}

// A Home toggle updates both visible feeds. A like from Profile or Saved
// mirrors into the unified feed while its local list updates independently.
export const projectOptimisticFeedInteractionAtom = atom(
  null,
  (_get, set, source: "home" | "post-list", update: UpdateFeedPosts) => {
    set(timelinePostsAtom, update);
    if (source === "home") set(followingPostsAtom, update);
  },
);

export const acknowledgeFeedBookmarkAtom = atom(
  null,
  (_get, set, change: { apId: string; bookmarked: boolean }) => {
    updateAllFeedPosts(set, (posts) =>
      posts.map((post) =>
        post.ap_id === change.apId
          ? { ...post, bookmarked: change.bookmarked }
          : post,
      ),
    );
  },
);

export const acknowledgeFeedEditAtom = atom(
  null,
  (_get, set, apId: string, edit: PostEditResult) => {
    updateAllFeedPosts(set, (posts) =>
      posts.map((post) =>
        post.ap_id === apId ? applyPostEdit(post, edit) : post,
      ),
    );
  },
);

export const hideFeedAuthorAtom = atom(
  null,
  (_get, set, authorApId: string) => {
    updateAllFeedPosts(set, (posts) =>
      posts.filter((post) => post.author.ap_id !== authorApId),
    );
  },
);

// Detail captures the first matching unified row as a version to compare
// against after the request settles.
export function getCachedTimelinePost(get: Getter, apId: string) {
  return get(timelinePostsAtom).find((post) => post.ap_id === apId);
}

type DetailInteraction = "like" | "repost";

function matchesDetailInteraction(
  post: Post,
  kind: DetailInteraction,
  desired: boolean,
): boolean {
  return (kind === "like" ? post.liked : post.reposted) === desired;
}

export function applyAcknowledgedDetailInteraction(
  post: Post,
  kind: DetailInteraction,
  desired: boolean,
): Post {
  if (matchesDetailInteraction(post, kind, desired)) return post;
  const delta = desired ? 1 : -1;
  return kind === "like"
    ? {
        ...post,
        liked: desired,
        like_count: Math.max(0, post.like_count + delta),
      }
    : {
        ...post,
        reposted: desired,
        announce_count: Math.max(0, post.announce_count + delta),
      };
}

export const acknowledgeDetailInteractionAtom = atom(
  null,
  (
    get,
    set,
    apId: string,
    kind: DetailInteraction,
    original: Post | undefined,
    desired: boolean,
  ): boolean => {
    const current = getCachedTimelinePost(get, apId);
    if (!current) return false;
    // A changed row may contain a newer optimistic action still in flight.
    // Report a conflict to the caller if that row has a different flag.
    if (current !== original)
      return !matchesDetailInteraction(current, kind, desired);
    set(timelinePostsAtom, (rows) =>
      rows.map((post) =>
        post === current
          ? applyAcknowledgedDetailInteraction(post, kind, desired)
          : post,
      ),
    );
    return false;
  },
);

export const acknowledgeFeedReplyAtom = atom(
  null,
  (
    _get,
    set,
    target: Pick<Post, "ap_id" | "reply_count">,
    beforeDetailLoad: Post | undefined,
  ) => {
    set(timelinePostsAtom, (rows) =>
      rows.map((post) =>
        post.ap_id === target.ap_id
          ? {
              ...post,
              // A row replaced since the detail read may already include
              // this reply. Keep its count if it differs from the target.
              reply_count:
                post === beforeDetailLoad ||
                post.reply_count === target.reply_count
                  ? target.reply_count + 1
                  : post.reply_count,
            }
          : post,
      ),
    );
  },
);

// Ordering key of the newest post ever incorporated into the visible feed,
// mirroring the server feed order `desc(published), desc(apId)`. "Newer" = a
// lexically greater key. Tracked SEPARATELY from timelinePostsAtom because the
// feed cap (MAX_TIMELINE_POSTS) evicts the newest head once the user scrolls
// deep; without this watermark, checkNewPosts would re-stage already-seen head
// posts (they fall out of the known-id set) and the "N new" pill would lie.
// A boost entry (forward-compat, see PostWithRepost) sorts at the ANNOUNCE's
// timestamp on the server, so its sort key uses repost_published when present
// — identical to `published` for every entry the current server emits.
const postKey = (p: Post): string =>
  `${(p as PostWithRepost).repost_published ?? p.published} ${p.ap_id}`;
export const newestSeenKeyAtom = identityScopedAtom<string | null>(null);
// Advance the watermark to the newest of its current value and the given post.
const bumpNewestSeen = (
  get: (a: typeof newestSeenKeyAtom) => string | null,
  set: (a: typeof newestSeenKeyAtom, v: string | null) => void,
  head: Post | undefined,
): void => {
  if (!head) return;
  const k = postKey(head);
  const cur = get(newestSeenKeyAtom);
  if (cur === null || k > cur) set(newestSeenKeyAtom, k);
};

function compareNewestFirst(left: Post, right: Post): number {
  return postKey(left) > postKey(right)
    ? -1
    : postKey(left) < postKey(right)
      ? 1
      : 0;
}

// Stage only fresh entries from an accepted home poll and preserve the visible
// feed until the user applies them.
export function stageNewTimelinePosts(
  get: Getter,
  set: Setter,
  head: Post[],
): void {
  if (head.length === 0) return;

  // Keyed by feed-ENTRY identity (feedItemKey): a boost entry shares the
  // boosted post's ap_id, so an ap_id set would wrongly swallow a new boost
  // of an already-shown post (and vice versa).
  const knownIds = new Set([
    ...get(timelinePostsAtom).map(feedItemKey),
    ...get(pendingNewPostsAtom).map(feedItemKey),
  ]);
  const watermark = get(newestSeenKeyAtom);
  // A head post is genuinely new only if it is BOTH unseen AND strictly newer
  // than the watermark. The watermark gate is what keeps an evicted-then-
  // refetched head post (no longer in knownIds, but not actually new) from
  // being re-staged as "new".
  const fresh = head.filter(
    (p) =>
      !get(deletedTimelinePostIdsAtom).has(p.ap_id) &&
      !knownIds.has(feedItemKey(p)) &&
      (watermark === null || postKey(p) > watermark),
  );
  if (fresh.length === 0) return;

  set(pendingNewPostsAtom, (prev) => {
    const prevIds = new Set(prev.map(feedItemKey));
    const merged = [
      ...fresh.filter((p) => !prevIds.has(feedItemKey(p))),
      ...prev,
    ];
    // Concurrent polls can return partially different head windows. Keep
    // their union in server key order even if the older snapshot settles
    // last; the first applied entry also owns the watermark advancement.
    merged.sort(compareNewestFirst);
    // Bound the staged buffer so a busy timeline can't grow it unbounded.
    return merged.slice(0, 100);
  });
}

// Prepend staged posts to the visible timeline and clear the indicator.
export function applyPendingTimelinePosts(get: Getter, set: Setter): void {
  const pending = get(pendingNewPostsAtom);
  if (pending.length === 0) return;
  const current = get(timelinePostsAtom);
  // Feed-ENTRY identity, so a staged boost is not dropped just because the
  // boosted post is already visible (they are distinct feed entries).
  const currentIds = new Set(current.map(feedItemKey));
  const deduped = pending.filter((p) => !currentIds.has(feedItemKey(p)));
  set(timelinePostsAtom, [...deduped, ...current]);
  set(pendingNewPostsAtom, []);
  // The applied posts are now incorporated at the head; advance the watermark.
  bumpNewestSeen(get, set, deduped[0]);
}

// Reset the staged buffer after a full home load. A supplemental ACK can sit
// behind a fresher server row, so find the newest surviving key.
function resetTimelineNewPosts(get: Getter, set: Setter): void {
  set(pendingNewPostsAtom, []);
  set(
    newestSeenKeyAtom,
    get(timelinePostsAtom).reduce<string | null>((newest, post) => {
      const key = postKey(post);
      return newest === null || key > newest ? key : newest;
    }, null),
  );
}

type HeadAcknowledgement = { post: Post; shown: boolean };
type HeadWindow = {
  ticket: object;
  community?: string;
  actorApId?: string;
  acknowledged: HeadAcknowledgement[];
};
// Only ACKs received during this full request may supplement its earlier
// snapshot. The next full request starts empty; no persistent overlay is kept.
export const timelineHeadWindowAtom = atom<HeadWindow | null>(null);
export const followingHeadWindowAtom = atom<HeadWindow | null>(null);

export const homeFeedCache = {
  all: {
    postsAtom: timelinePostsAtom,
    loadingAtom: timelineLoadingAtom,
    loadingMoreAtom: timelineLoadingMoreAtom,
    hasMoreAtom: timelineHasMoreAtom,
    cursorAtom: timelineCursorAtom,
    loadedAtAtom: timelineLoadedAtAtom,
    scrollTopAtom: timelineScrollTopAtom,
    loadErrorAtom: timelineLoadErrorAtom,
    headWindowAtom: timelineHeadWindowAtom,
  },
  following: {
    postsAtom: followingPostsAtom,
    loadingAtom: followingLoadingAtom,
    loadingMoreAtom: followingLoadingMoreAtom,
    hasMoreAtom: followingHasMoreAtom,
    cursorAtom: followingCursorAtom,
    loadedAtAtom: followingLoadedAtAtom,
    scrollTopAtom: followingScrollTopAtom,
    loadErrorAtom: followingLoadErrorAtom,
    headWindowAtom: followingHeadWindowAtom,
  },
} as const;

export type HomeFeedTab = keyof typeof homeFeedCache;

// Read the clock when Home opens or switches tabs. An empty, pageable feed
// still has a cache window to resume, and a saved offset of zero is valid.
export function readFeedResumeScroll(
  get: Getter,
  tab: HomeFeedTab,
): number | null {
  const { postsAtom, loadedAtAtom, hasMoreAtom, cursorAtom, scrollTopAtom } =
    homeFeedCache[tab];
  const posts = get(postsAtom);
  const loadedAt = get(loadedAtAtom);
  const olderPage = get(hasMoreAtom) && get(cursorAtom) !== null;
  return (posts.length > 0 || olderPage) &&
    loadedAt !== null &&
    Date.now() - loadedAt < 60_000
    ? get(scrollTopAtom)
    : null;
}

function acknowledgeFeedPost(
  get: Getter,
  set: Setter,
  postsAtom: typeof timelinePostsAtom,
  windowAtom: PrimitiveAtom<HeadWindow | null>,
  post: Post,
  show: boolean,
): void {
  if (get(deletedTimelinePostIdsAtom).has(post.ap_id)) return;
  const key = feedItemKey(post);
  if (show) {
    set(postsAtom, (rows) => {
      const position = rows.findIndex((row) => feedItemKey(row) === key);
      if (position < 0) return [post, ...rows].slice(0, MAX_TIMELINE_POSTS);
      // A GET can show the committed post before the POST ACK arrives. Keep
      // its server position and current local fields, with only one entry.
      return rows.filter(
        (row, index) => feedItemKey(row) !== key || index === position,
      );
    });
  }
  const window = get(windowAtom);
  if (!window) return;
  if (
    windowAtom === timelineHeadWindowAtom &&
    window.community !== get(scopeQueryAtom)?.community
  )
    return;
  const previous = window.acknowledged.find(
    (entry) => feedItemKey(entry.post) === key,
  );
  set(windowAtom, {
    ...window,
    acknowledged: [
      { post, shown: show || previous?.shown === true },
      ...window.acknowledged.filter((entry) => feedItemKey(entry.post) !== key),
    ].slice(0, MAX_TIMELINE_POSTS),
  });
}

function reconcileHeadAcknowledgements(
  server: Post[],
  current: Post[],
  window: HeadWindow,
  deleted: ReadonlySet<string>,
): Post[] {
  const currentRows = new Map(current.map((post) => [feedItemKey(post), post]));
  const acknowledged = new Map<string, Post>();
  const displayed = new Set<string>();
  const removed = new Set<string>();
  for (const entry of window.acknowledged) {
    const key = feedItemKey(entry.post);
    const visible = currentRows.get(key);
    if (deleted.has(entry.post.ap_id) || (entry.shown && !visible)) {
      removed.add(key);
    } else {
      acknowledged.set(key, visible ?? entry.post);
      if (visible) displayed.add(key);
    }
  }
  const seen = new Set<string>();
  const merged: Post[] = [];
  for (const post of server) {
    const key = feedItemKey(post);
    if (seen.has(key) || removed.has(key) || deleted.has(post.ap_id)) continue;
    seen.add(key);
    // Keep server order and the normal create acknowledgement projection.
    const row = displayed.has(key) ? acknowledged.get(key)! : post;
    const visible = currentRows.get(key);
    merged.push(preserveNewerPostEdit(row, visible));
  }
  const missing = [...acknowledged].filter(([key]) => !seen.has(key));
  missing.sort(([, left], [, right]) => compareNewestFirst(left, right));
  for (const [, post] of missing) {
    const position = merged.findIndex((row) => postKey(row) < postKey(post));
    merged.splice(position < 0 ? merged.length : position, 0, post);
  }
  return merged.slice(0, MAX_TIMELINE_POSTS);
}

// The reader still owns admission and cleanup. Publish its accepted page in
// one store turn, including the window used for subsequent paging and resume.
export function publishAcceptedHomeFeedHead(
  get: Getter,
  set: Setter,
  kind: HomeFeedTab,
  page: TimelinePage,
  bookmarkRead: BookmarkRead,
): void {
  const { postsAtom, headWindowAtom, cursorAtom, hasMoreAtom, loadedAtAtom } =
    homeFeedCache[kind];
  set(
    postsAtom,
    reconcileHeadAcknowledgements(
      reconcileBookmarkRead(get, bookmarkRead, page.posts, get(postsAtom))!,
      get(postsAtom),
      get(headWindowAtom)!,
      get(deletedTimelinePostIdsAtom),
    ),
  );
  set(cursorAtom, page.nextCursor);
  set(hasMoreAtom, page.hasMore);
  set(loadedAtAtom, Date.now());
  if (kind === "all") resetTimelineNewPosts(get, set);
}

// A confirmed create is published into the two cached feeds before the caller
// may clear its draft. Keep this synchronous so a pending head GET reconciles
// the ACK in the same store turn, and never retain an overlay beyond that GET.
export const acknowledgeCreatedPostAtom = atom(
  null,
  (
    get,
    set,
    input: {
      post: Post;
      communityApId?: string;
      visibility: PostVisibility;
    },
  ) => {
    const { post, communityApId, visibility } = input;
    const activeFilter = get(scopeQueryAtom)?.community;
    const showsInActiveFeed = !activeFilter
      ? true
      : communityApId === activeFilter
        ? true
        : !communityApId &&
          (visibility === "public" || visibility === "unlisted");
    if (showsInActiveFeed) {
      acknowledgeFeedPost(
        get,
        set,
        timelinePostsAtom,
        timelineHeadWindowAtom,
        post,
        true,
      );
      // The watermark survives head eviction while this identity is active.
      if (!get(deletedTimelinePostIdsAtom).has(post.ap_id))
        bumpNewestSeen(get, set, post);
    }
    // Own personal non-direct posts belong to following too. A cold first
    // load records an ACK for reconciliation but does not invent a visible row.
    if (!communityApId && visibility !== "direct") {
      acknowledgeFeedPost(
        get,
        set,
        followingPostsAtom,
        followingHeadWindowAtom,
        post,
        get(followingLoadedAtAtom) !== null,
      );
    }
  },
);

// Successful deletion wins over delayed GETs and later create ACKs for the
// lifetime of this store, while the write's HTTP outcome stays in timeline.
export const markDeletedFeedPostAtom = atom(null, (get, set, apId: string) => {
  set(
    deletedTimelinePostIdsAtom,
    new Set([...get(deletedTimelinePostIdsAtom), apId]),
  );
  updateAllFeedPosts(set, (posts) =>
    posts.filter((post) => post.ap_id !== apId),
  );
});
