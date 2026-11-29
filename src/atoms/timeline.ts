import { atom, type Getter, type Setter } from "jotai/vanilla";
import { feedItemKey, type ActorStories, type Post } from "../types/index.ts";
import { tAtom } from "./i18n.ts";
import {
  fetchStories,
  fetchTimeline,
  unbookmarkPost,
  deletePost,
} from "../lib/api.ts";
import { fetchFollowingTimeline } from "../lib/api/posts.ts";
import {
  actorAtom,
  authSessionEpochAtom,
  instancesLoadingAtom,
  logoutBusyAtom,
} from "./auth.ts";
import { pushToast, toastWriter } from "./toast.ts";
import { toggleBookmark } from "./posts.ts";
import { scopeQueryAtom } from "./scope.ts";
import {
  timelinePostsAtom,
  timelineLoadingAtom,
  timelineLoadingMoreAtom,
  timelineHasMoreAtom,
  timelineCursorAtom,
  timelineLoadedAtAtom,
  timelineScrollTopAtom,
  timelineLoadErrorAtom,
  followingPostsAtom,
  followingLoadingAtom,
  followingLoadingMoreAtom,
  followingHasMoreAtom,
  followingCursorAtom,
  followingLoadedAtAtom,
  followingScrollTopAtom,
  followingLoadErrorAtom,
  pendingNewPostsAtom,
  newestSeenKeyAtom,
  MAX_TIMELINE_POSTS,
  feedIdentityMarkerAtom,
  scopedFeedAtom,
  deletedTimelinePostIdsAtom,
  postKey,
  bumpNewestSeen,
  timelineHeadWindowAtom,
  followingHeadWindowAtom,
  reconcileHeadAcknowledgements,
  markDeletedFeedPostAtom,
} from "./feed-cache.ts";
export {
  timelinePostsAtom,
  timelineLoadingAtom,
  timelineLoadingMoreAtom,
  timelineHasMoreAtom,
  timelineCursorAtom,
  timelineLoadedAtAtom,
  timelineScrollTopAtom,
  timelineLoadErrorAtom,
  followingPostsAtom,
  followingLoadingAtom,
  followingLoadingMoreAtom,
  followingHasMoreAtom,
  followingCursorAtom,
  followingLoadedAtAtom,
  followingScrollTopAtom,
  followingLoadErrorAtom,
  pendingNewPostsAtom,
  newestSeenKeyAtom,
} from "./feed-cache.ts";
import {
  type BookmarkMutation,
  type BookmarkRead,
  acknowledgeBookmarkReadAtom,
  beginBookmarkMutation,
  beginBookmarkRead,
  bindBookmarkReadMutation,
  finishBookmarkRead,
  hasBookmarkAcknowledgement,
  isBookmarkMutationCurrent,
  ownsBookmarkRead,
  reconcileBookmarkRead,
  settleBookmarkMutation,
} from "./bookmark-reads.ts";
// --- Home feed tab ---
//
// "all" = the unified home (own + follows + communities, optionally narrowed
// by the community view filter); "following" = the following-only feed
// (GET /api/timeline/following). TRANSIENT like the scope filter: it survives
// route round trips (post detail and back) but resets to "all" on reload.
export type HomeFeedTab = "all" | "following";
export const homeFeedTabAtom = atom<HomeFeedTab>("all");

// Keep both deletion entrypoints on the same success-only cache transition.
// A refusal or missing ACK throws without registering a deletion or hiding rows.
export const deleteTimelinePostAtom = atom(
  null,
  async (get, set, apId: string) => {
    await deletePost(apId);
    set(markDeletedFeedPostAtom, apId);
  },
);

export const beginTimelineBookmarkMutationAtom = atom(
  null,
  (
    get,
    set,
    change: { actorApId: string; apId: string; bookmarked: boolean },
  ): BookmarkMutation | null => beginBookmarkMutation(get, set, change),
);

export const settleTimelineBookmarkMutationAtom = atom(
  null,
  (
    get,
    set,
    input: { mutation: BookmarkMutation; success: boolean },
  ): { current: boolean; applied: boolean } => {
    const result = settleBookmarkMutation(
      get,
      set,
      input.mutation,
      input.success,
    );
    if (result.markRead) set(acknowledgeBookmarkReadAtom, result.markRead);
    if (result.publish) {
      const change = result.publish;
      for (const feed of [
        timelinePostsAtom,
        followingPostsAtom,
        pendingNewPostsAtom,
      ]) {
        set(feed, (prev) =>
          prev.map((post) =>
            post.ap_id === change.apId
              ? { ...post, bookmarked: change.bookmarked }
              : post,
          ),
        );
      }
    }
    return {
      current: result.current,
      applied: result.publish?.ticket === input.mutation.ticket,
    };
  },
);

// Legacy direct ACKs are independent successful operations at their call time.
export const acknowledgeTimelineBookmarkAtom = atom(
  null,
  (
    _get,
    set,
    change: { actorApId: string; apId: string; bookmarked: boolean },
  ): boolean => {
    const mutation = set(beginTimelineBookmarkMutationAtom, change);
    if (!mutation) return false;
    return set(settleTimelineBookmarkMutationAtom, { mutation, success: true })
      .current;
  },
);

export const unbookmarkTimelinePostAtom = atom(
  null,
  async (get, set, apId: string): Promise<boolean> => {
    const actorApId = get(actorAtom)?.ap_id;
    if (!actorApId || get(logoutBusyAtom)) return false;
    const mutation = set(beginTimelineBookmarkMutationAtom, {
      actorApId,
      apId,
      bookmarked: false,
    });
    if (!mutation) return false;
    try {
      await unbookmarkPost(apId);
      return set(settleTimelineBookmarkMutationAtom, {
        mutation,
        success: true,
      }).current;
    } catch (error) {
      set(settleTimelineBookmarkMutationAtom, { mutation, success: false });
      throw error;
    }
  },
);

// Keep optimistic rollback inside the same store-local ACK boundary as reads.
// A failed earlier Home request must not reverse a later confirmed Detail or
// Bookmarks interaction, even if the resulting flag equals its optimistic one.
export const toggleTimelineBookmarkAtom = atom(
  null,
  async (get, set, post: Post) => {
    const actorApId = get(actorAtom)?.ap_id;
    // toggleBookmark would send even when its optimistic callback declines, so
    // gate before invoking it while the selected instance is being observed.
    if (!actorApId || get(logoutBusyAtom) || get(instancesLoadingAtom)) return;
    const interaction = beginBookmarkRead(get, set);
    let mutation: BookmarkMutation | null = null;
    let settled = false;
    try {
      await toggleBookmark(
        post,
        (update) => {
          // toggleBookmark can decline a duplicate before this callback. Start
          // a ticket only once it actually applies the optimistic update.
          if (!mutation) {
            mutation = set(beginTimelineBookmarkMutationAtom, {
              actorApId,
              apId: post.ap_id,
              bookmarked: !post.bookmarked,
            });
            if (mutation)
              bindBookmarkReadMutation(get, set, interaction, mutation);
          }
          if (!mutation || !isBookmarkMutationCurrent(get, mutation)) return;
          set(timelinePostsAtom, update);
          set(followingPostsAtom, update);
        },
        () => {
          if (!mutation) return;
          settled = true;
          set(settleTimelineBookmarkMutationAtom, { mutation, success: true });
        },
        () => !hasBookmarkAcknowledgement(get, interaction, post.ap_id),
      );
    } finally {
      if (mutation && !settled)
        set(settleTimelineBookmarkMutationAtom, { mutation, success: false });
      finishBookmarkRead(get, set, interaction);
    }
  },
);

// Poll the timeline head and stage any posts newer than the current top one.
// Cheap and idempotent: it only stages posts not already shown or staged, and
// silently no-ops on error (the indicator is non-critical).
export const checkNewPostsAtom = atom(null, async (get, set) => {
  // Nothing to compare against yet (or the primary list never loaded).
  if (get(timelinePostsAtom).length === 0) return;

  const gen = get(timelineRequestsAtom).generation;
  const community = get(scopeQueryAtom)?.community;

  const bookmarkRead = beginFeedBookmarkRead(
    get,
    set,
    unifiedBookmarkReadsAtom,
  );
  try {
    const { posts: serverHead } = await fetchTimeline({
      limit: 20,
      community,
    });
    // A reload invalidates the prior head, including A -> B -> A switches.
    // Check the scope too: its atom can change before the page starts reloading.
    if (
      !ownsBookmarkRead(get, bookmarkRead) ||
      gen !== get(timelineRequestsAtom).generation ||
      community !== get(scopeQueryAtom)?.community
    )
      return;
    const head = reconcileBookmarkRead(get, bookmarkRead, serverHead, [
      ...get(timelinePostsAtom),
      ...get(pendingNewPostsAtom),
    ])!;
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
      merged.sort((left, right) =>
        postKey(left) > postKey(right)
          ? -1
          : postKey(left) < postKey(right)
            ? 1
            : 0,
      );
      // Bound the staged buffer so a busy timeline can't grow it unbounded.
      return merged.slice(0, 100);
    });
  } catch (e) {
    if (!ownsBookmarkRead(get, bookmarkRead)) return;
    console.error("Failed to check for new posts:", e);
  } finally {
    finishFeedBookmarkRead(get, set, unifiedBookmarkReadsAtom, bookmarkRead);
  }
});

// Prepend staged posts to the visible timeline and clear the indicator.
export const applyNewPostsAtom = atom(null, (get, set) => {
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
});

// --- Story state ---
export const actorStoriesAtom = scopedFeedAtom<ActorStories[]>([]);
export const storiesLoadingAtom = scopedFeedAtom(true);
export const storiesErrorAtom = scopedFeedAtom<string | null>(null);
const storiesLoadGenerationAtom = atom(0);
export const showStoryViewerAtom = scopedFeedAtom(false);
export const storyViewerActorIndexAtom = scopedFeedAtom(0);
export const showStoryComposerAtom = atom(false);

// --- Actions ---

// Monotonic generation guards. Switching the home filter fires a fresh load; a
// slow prior fetch must NOT land its result over a newer view (last-writer-wins
// would let a slow "すべて" response overwrite the community you just picked).
// Each full reload bumps the counter and bails if superseded; loadMore captures
// the counter and bails if a reload happened mid-flight.
// Request ownership belongs to each feed in this Jotai store. Replacing the
// head invalidates its old pager without waiting for that network request.
type FeedRequests = { generation: number; pager: object | null };
const timelineRequestsAtom = atom<FeedRequests>({ generation: 0, pager: null });
const followingRequestsAtom = atom<FeedRequests>({
  generation: 0,
  pager: null,
});
// These store-local sets own only this feed's GET windows. Concurrent polls
// remain independent, while a full reload retires every prior GET immediately.
const unifiedBookmarkReadsAtom = atom<ReadonlySet<BookmarkRead>>(
  new Set<BookmarkRead>(),
);
const followingBookmarkReadsAtom = atom<ReadonlySet<BookmarkRead>>(
  new Set<BookmarkRead>(),
);
type FeedBookmarkReadsAtom = typeof unifiedBookmarkReadsAtom;

function beginFeedBookmarkRead(
  get: Getter,
  set: Setter,
  readsAtom: FeedBookmarkReadsAtom,
): BookmarkRead {
  const read = beginBookmarkRead(get, set);
  set(readsAtom, new Set(get(readsAtom)).add(read));
  return read;
}

function finishFeedBookmarkRead(
  get: Getter,
  set: Setter,
  readsAtom: FeedBookmarkReadsAtom,
  read: BookmarkRead,
): void {
  finishBookmarkRead(get, set, read);
  const reads = get(readsAtom);
  if (!reads.has(read)) return;
  const next = new Set(reads);
  next.delete(read);
  set(readsAtom, next);
}

function retireFeedBookmarkReads(
  get: Getter,
  set: Setter,
  readsAtom: FeedBookmarkReadsAtom,
): void {
  for (const read of get(readsAtom)) finishBookmarkRead(get, set, read);
  set(readsAtom, new Set<BookmarkRead>());
}
export const loadTimelineAtom = atom(null, async (get, set) => {
  const requestIdentityMarker = get(feedIdentityMarkerAtom);
  const requestAuthEpoch = get(authSessionEpochAtom);
  retireFeedBookmarkReads(get, set, unifiedBookmarkReadsAtom);
  const gen = get(timelineRequestsAtom).generation + 1;
  const community = get(scopeQueryAtom)?.community;
  const actorApId = get(actorAtom)?.ap_id;
  const ticket = {};
  set(timelineHeadWindowAtom, {
    ticket,
    community,
    actorApId,
    acknowledged: [],
  });
  set(timelineRequestsAtom, { generation: gen, pager: null });
  set(timelineCursorAtom, null);
  set(timelineLoadingMoreAtom, false);
  // These candidates belong to the previous head. Clear immediately, so the
  // pill cannot apply them while the replacement view is loading or offline.
  set(pendingNewPostsAtom, []);
  if (get(timelinePostsAtom).length === 0) set(timelineLoadingAtom, true);
  set(timelineLoadErrorAtom, null);
  set(timelineHasMoreAtom, true);
  const ownsHead = () =>
    gen === get(timelineRequestsAtom).generation &&
    get(timelineHeadWindowAtom)?.ticket === ticket &&
    actorApId === get(actorAtom)?.ap_id &&
    community === get(scopeQueryAtom)?.community;
  const bookmarkRead = beginFeedBookmarkRead(
    get,
    set,
    unifiedBookmarkReadsAtom,
  );
  try {
    const page = await fetchTimeline({
      limit: 20,
      community,
    });
    if (!ownsHead() || !ownsBookmarkRead(get, bookmarkRead)) return;
    set(
      timelinePostsAtom,
      reconcileHeadAcknowledgements(
        reconcileBookmarkRead(
          get,
          bookmarkRead,
          page.posts,
          get(timelinePostsAtom),
        )!,
        get(timelinePostsAtom),
        get(timelineHeadWindowAtom)!,
        get(deletedTimelinePostIdsAtom),
      ),
    );
    set(timelineCursorAtom, page.nextCursor);
    set(timelineHasMoreAtom, page.hasMore);
    set(timelineLoadedAtAtom, Date.now());
    // Scope-specific reset: a supplemental ACK can sit behind a newer server
    // row, so the freshest surviving key rather than ACK position is the head.
    set(pendingNewPostsAtom, []);
    set(
      newestSeenKeyAtom,
      get(timelinePostsAtom).reduce<string | null>((newest, post) => {
        const key = postKey(post);
        return newest === null || key > newest ? key : newest;
      }, null),
    );
  } catch (e) {
    if (!ownsHead() || !ownsBookmarkRead(get, bookmarkRead)) return;
    console.error("Failed to load timeline:", e);
    set(timelineLoadErrorAtom, get(tAtom)("common.loadFailed"));
  } finally {
    finishFeedBookmarkRead(get, set, unifiedBookmarkReadsAtom, bookmarkRead);
    if (get(timelineHeadWindowAtom)?.ticket === ticket)
      set(timelineHeadWindowAtom, null);
    if (
      gen === get(timelineRequestsAtom).generation &&
      requestIdentityMarker === get(feedIdentityMarkerAtom)
    ) {
      if (requestAuthEpoch !== get(authSessionEpochAtom) || get(logoutBusyAtom))
        set(timelineLoadErrorAtom, get(tAtom)("common.loadFailed"));
      set(timelineLoadingAtom, false);
    }
  }
});

// Both feeds share the older-page lifecycle. Keep its ticket, bookmark read,
// cursor, and identity fences together so either feed cannot publish a page
// (or an error) after its request has lost ownership.
async function loadOlderFeedPage(
  get: Getter,
  set: Setter,
  kind: HomeFeedTab,
): Promise<void> {
  const requestsAtom =
    kind === "all" ? timelineRequestsAtom : followingRequestsAtom;
  const postsAtom = kind === "all" ? timelinePostsAtom : followingPostsAtom;
  const loadingMoreAtom =
    kind === "all" ? timelineLoadingMoreAtom : followingLoadingMoreAtom;
  const hasMoreAtom =
    kind === "all" ? timelineHasMoreAtom : followingHasMoreAtom;
  const cursorAtom = kind === "all" ? timelineCursorAtom : followingCursorAtom;
  const bookmarkReadsAtom =
    kind === "all" ? unifiedBookmarkReadsAtom : followingBookmarkReadsAtom;
  const requestIdentityMarker = get(feedIdentityMarkerAtom);
  const loadingMore = get(loadingMoreAtom);
  const hasMore = get(hasMoreAtom);
  const cursor = get(cursorAtom);
  // No server cursor means there is no defined "next older" boundary to resume
  // from — stop rather than refetch the head (which would re-serve page 1).
  if (loadingMore || get(requestsAtom).pager !== null || !hasMore || !cursor)
    return;

  const community = kind === "all" ? get(scopeQueryAtom)?.community : undefined;
  const ticket = {};
  const gen = get(requestsAtom).generation;
  set(requestsAtom, { generation: gen, pager: ticket });
  set(loadingMoreAtom, true);
  const ownsPager = () => {
    const active = get(requestsAtom);
    return active.generation === gen && active.pager === ticket;
  };
  const bookmarkRead = beginFeedBookmarkRead(get, set, bookmarkReadsAtom);
  const ownsPage = () =>
    ownsPager() &&
    ownsBookmarkRead(get, bookmarkRead) &&
    (kind !== "all" || community === get(scopeQueryAtom)?.community) &&
    get(cursorAtom) === cursor;
  try {
    // Echo the server-issued composite cursor, never a post's ap_id: a bare
    // ap_id decodes as a legacy cursor and can re-serve page 1 forever.
    const page =
      kind === "all"
        ? await fetchTimeline({ limit: 20, before: cursor, community })
        : await fetchFollowingTimeline({ limit: 20, before: cursor });
    if (!ownsPage()) return;
    if (page.posts.length > 0) {
      // Cap the in-memory feed: the IntersectionObserver auto-fires load-more on
      // scroll, so an unbounded append would grow the live <For> DOM, memory, and
      // the per-interaction O(n) array realloc without limit. The feed is
      // newest-first and load-more appends OLDER posts at the tail, so slice(-N)
      // keeps the window the user is actively scrolling through (the oldest tail)
      // and evicts the already-scrolled-past newest head (a scroll back to the
      // very top then re-fetches). The staging buffer is likewise capped.
      const reconciled = reconcileBookmarkRead(
        get,
        bookmarkRead,
        page.posts,
        get(postsAtom),
      )!;
      const survivingPage = reconciled.filter(
        (post) => !get(deletedTimelinePostIdsAtom).has(post.ap_id),
      );
      const merged = [...get(postsAtom), ...survivingPage];
      set(
        postsAtom,
        merged.length > MAX_TIMELINE_POSTS
          ? merged.slice(-MAX_TIMELINE_POSTS)
          : merged,
      );
    }
    set(cursorAtom, page.nextCursor);
    set(hasMoreAtom, page.hasMore);
  } catch (e) {
    if (!ownsPage()) return;
    console.error("Failed to load more:", e);
    pushToast(toastWriter(set), get(tAtom)("common.loadFailed"), {
      kind: "error",
    });
  } finally {
    finishFeedBookmarkRead(get, set, bookmarkReadsAtom, bookmarkRead);
    if (ownsPager()) {
      set(requestsAtom, { generation: gen, pager: null });
      if (requestIdentityMarker === get(feedIdentityMarkerAtom))
        set(loadingMoreAtom, false);
    }
  }
}

export const loadMoreTimelineAtom = atom(null, (get, set) =>
  loadOlderFeedPage(get, set, "all"),
);

// Following keeps its own store-scoped generation and active pager ticket.
// Full (re)load of the following-only feed. Mirrors loadTimelineAtom minus the
// pieces that are unified-home-only (scope filter, staged new-posts buffer).
export const loadFollowingTimelineAtom = atom(null, async (get, set) => {
  const requestIdentityMarker = get(feedIdentityMarkerAtom);
  const requestAuthEpoch = get(authSessionEpochAtom);
  retireFeedBookmarkReads(get, set, followingBookmarkReadsAtom);
  const gen = get(followingRequestsAtom).generation + 1;
  const actorApId = get(actorAtom)?.ap_id;
  const ticket = {};
  set(followingHeadWindowAtom, {
    ticket,
    actorApId,
    acknowledged: [],
  });
  set(followingRequestsAtom, { generation: gen, pager: null });
  set(followingCursorAtom, null);
  set(followingLoadingMoreAtom, false);
  if (get(followingPostsAtom).length === 0) set(followingLoadingAtom, true);
  set(followingLoadErrorAtom, null);
  set(followingHasMoreAtom, true);
  const bookmarkRead = beginFeedBookmarkRead(
    get,
    set,
    followingBookmarkReadsAtom,
  );
  try {
    const page = await fetchFollowingTimeline({ limit: 20 });
    if (
      gen !== get(followingRequestsAtom).generation ||
      actorApId !== get(actorAtom)?.ap_id ||
      !ownsBookmarkRead(get, bookmarkRead) ||
      get(followingHeadWindowAtom)?.ticket !== ticket
    )
      return;
    set(
      followingPostsAtom,
      reconcileHeadAcknowledgements(
        reconcileBookmarkRead(
          get,
          bookmarkRead,
          page.posts,
          get(followingPostsAtom),
        )!,
        get(followingPostsAtom),
        get(followingHeadWindowAtom)!,
        get(deletedTimelinePostIdsAtom),
      ),
    );
    set(followingCursorAtom, page.nextCursor);
    set(followingHasMoreAtom, page.hasMore);
    set(followingLoadedAtAtom, Date.now());
  } catch (e) {
    if (
      gen !== get(followingRequestsAtom).generation ||
      actorApId !== get(actorAtom)?.ap_id ||
      !ownsBookmarkRead(get, bookmarkRead)
    )
      return;
    console.error("Failed to load following timeline:", e);
    set(followingLoadErrorAtom, get(tAtom)("common.loadFailed"));
  } finally {
    finishFeedBookmarkRead(get, set, followingBookmarkReadsAtom, bookmarkRead);
    if (get(followingHeadWindowAtom)?.ticket === ticket)
      set(followingHeadWindowAtom, null);
    if (
      gen === get(followingRequestsAtom).generation &&
      requestIdentityMarker === get(feedIdentityMarkerAtom)
    ) {
      if (requestAuthEpoch !== get(authSessionEpochAtom) || get(logoutBusyAtom))
        set(followingLoadErrorAtom, get(tAtom)("common.loadFailed"));
      set(followingLoadingAtom, false);
    }
  }
});

export const loadMoreFollowingTimelineAtom = atom(null, (get, set) =>
  loadOlderFeedPage(get, set, "following"),
);

export const loadStoriesAtom = atom(null, async (get, set) => {
  const marker = get(feedIdentityMarkerAtom);
  const epoch = get(authSessionEpochAtom);
  const current = () =>
    marker === get(feedIdentityMarkerAtom) &&
    epoch === get(authSessionEpochAtom) &&
    !get(logoutBusyAtom);
  const gen = get(storiesLoadGenerationAtom) + 1;
  set(storiesLoadGenerationAtom, gen);
  set(storiesErrorAtom, null);
  try {
    // Filter the StoryBar by the inhabited scope: personal observes self +
    // followed (no community param); a community scope passes its ap_id so the
    // backend returns only that community's members' stories (member-gated).
    const scope = get(scopeQueryAtom);
    const data = await fetchStories(scope?.community);
    if (gen !== get(storiesLoadGenerationAtom) || !current()) return;
    set(actorStoriesAtom, data);
  } catch (e) {
    if (gen !== get(storiesLoadGenerationAtom) || !current()) return;
    console.error("Failed to load stories:", e);
    set(storiesErrorAtom, get(tAtom)("story.loadFailed"));
  } finally {
    if (
      gen === get(storiesLoadGenerationAtom) &&
      marker === get(feedIdentityMarkerAtom)
    ) {
      if (!current()) set(storiesErrorAtom, get(tAtom)("story.loadFailed"));
      set(storiesLoadingAtom, false);
    }
  }
});
