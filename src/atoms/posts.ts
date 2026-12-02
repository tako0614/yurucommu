import { atom, type WritableAtom } from "jotai/vanilla";
import type { Post } from "../types/index.ts";
import {
  bookmarkPost,
  deletePost,
  likePost,
  repostPost,
  unbookmarkPost,
  unlikePost,
  unrepostPost,
} from "../lib/api.ts";
import { actorAtom, logoutBusyAtom } from "./auth.ts";
import {
  acknowledgeBookmarkReadAtom,
  beginBookmarkMutation,
  settleBookmarkMutation,
  type BookmarkMutation,
} from "./bookmark-reads.ts";
import {
  acknowledgeFeedBookmarkAtom,
  markDeletedFeedPostAtom,
  projectOptimisticFeedInteractionAtom,
} from "./feed-cache.ts";

type PostsSetter = WritableAtom<
  Post[],
  [Post[] | ((prev: Post[]) => Post[])],
  void
>;

function updatePost(
  posts: Post[],
  apId: string,
  updater: (p: Post) => Post,
): Post[] {
  return posts.map((p) => (p.ap_id === apId ? updater(p) : p));
}

// Tracks in-flight "action:apId" toggles. A rapid double-tap would otherwise read
// the same pre-toggle snapshot twice and apply the optimistic delta twice (e.g.
// like_count +2) while the server records it once — a permanent local count drift
// until refetch. While a toggle for a key is outstanding, further taps no-op.
const inFlightToggles = new Set<string>();

type UpdatePosts = (update: (posts: Post[]) => Post[]) => void;

type OptimisticToggleCallbacks = {
  setPosts: UpdatePosts;
  onAcknowledged?: () => void;
  canRollback?: () => boolean;
  beforeRollback?: () => void;
};

// Optimistic toggle: apply the UI change immediately, call the API, and roll
// back if it fails. Keeps the like/repost/bookmark buttons snappy instead of
// waiting a network round-trip before reflecting the tap. Re-throws on failure
// so the caller can surface a toast (the revert alone is silent).
async function optimisticToggle(
  key: string,
  apId: string,
  start: () => OptimisticToggleCallbacks,
  apply: (p: Post) => Post,
  revert: (p: Post) => Post,
  call: () => Promise<unknown>,
) {
  if (inFlightToggles.has(key)) return;
  inFlightToggles.add(key);
  const {
    setPosts,
    onAcknowledged,
    canRollback = () => true,
    beforeRollback,
  } = start();
  setPosts((prev) => updatePost(prev, apId, apply));
  try {
    await call();
    onAcknowledged?.();
  } catch (e) {
    console.error("Interaction failed:", e);
    if (canRollback()) {
      beforeRollback?.();
      setPosts((prev) => updatePost(prev, apId, revert));
    }
    throw e;
  } finally {
    inFlightToggles.delete(key);
  }
}

export async function toggleLike(post: Post, setPosts: UpdatePosts) {
  const liked = post.liked;
  await optimisticToggle(
    `like:${post.ap_id}`,
    post.ap_id,
    () => ({ setPosts }),
    (p) => ({
      ...p,
      liked: !liked,
      like_count: p.like_count + (liked ? -1 : 1),
    }),
    (p) => ({ ...p, liked, like_count: p.like_count + (liked ? 1 : -1) }),
    () => (liked ? unlikePost(post.ap_id) : likePost(post.ap_id)),
  );
}

export async function toggleRepost(post: Post, setPosts: UpdatePosts) {
  const reposted = post.reposted;
  await optimisticToggle(
    `repost:${post.ap_id}`,
    post.ap_id,
    () => ({ setPosts }),
    (p) => ({
      ...p,
      reposted: !reposted,
      announce_count: p.announce_count + (reposted ? -1 : 1),
    }),
    (p) => ({
      ...p,
      reposted,
      announce_count: p.announce_count + (reposted ? 1 : -1),
    }),
    () => (reposted ? unrepostPost(post.ap_id) : repostPost(post.ap_id)),
  );
}

export async function toggleBookmark(
  post: Post,
  start: () => OptimisticToggleCallbacks,
) {
  const bookmarked = post.bookmarked;
  await optimisticToggle(
    `bookmark:${post.ap_id}`,
    post.ap_id,
    start,
    (p) => ({ ...p, bookmarked: !bookmarked }),
    (p) => ({ ...p, bookmarked }),
    () => (bookmarked ? unbookmarkPost(post.ap_id) : bookmarkPost(post.ap_id)),
  );
}

export const togglePostListLikeAtom = atom(
  null,
  (_get, set, post: Post, setLocalPosts: Parameters<typeof toggleLike>[1]) =>
    toggleLike(post, (update) => {
      setLocalPosts(update);
      set(projectOptimisticFeedInteractionAtom, "post-list", update);
    }),
);

// Keep both deletion entrypoints on the same success-only cache transition.
// A refusal or missing ACK throws without registering a deletion or hiding rows.
export const deletePostAtom = atom(null, async (get, set, apId: string) => {
  await deletePost(apId);
  set(markDeletedFeedPostAtom, apId);
});

export const beginPostBookmarkMutationAtom = atom(
  null,
  (
    get,
    set,
    change: { actorApId: string; apId: string; bookmarked: boolean },
  ): BookmarkMutation | null => beginBookmarkMutation(get, set, change),
);

export const settlePostBookmarkMutationAtom = atom(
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
    if (result.publish) set(acknowledgeFeedBookmarkAtom, result.publish);
    return {
      current: result.current,
      applied: result.publish?.ticket === input.mutation.ticket,
    };
  },
);

export const unbookmarkPostAtom = atom(
  null,
  async (get, set, apId: string): Promise<boolean> => {
    const actorApId = get(actorAtom)?.ap_id;
    if (!actorApId || get(logoutBusyAtom)) return false;
    const mutation = set(beginPostBookmarkMutationAtom, {
      actorApId,
      apId,
      bookmarked: false,
    });
    if (!mutation) return false;
    try {
      await unbookmarkPost(apId);
      return set(settlePostBookmarkMutationAtom, {
        mutation,
        success: true,
      }).current;
    } catch (error) {
      set(settlePostBookmarkMutationAtom, { mutation, success: false });
      throw error;
    }
  },
);
