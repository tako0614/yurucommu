import { createEffect, createSignal, untrack, type Accessor } from "solid-js";
import { ApiError, fetchPost, fetchReplies } from "../lib/api.ts";
import { decodeApIdParam } from "../lib/routeApId.ts";
import type { InteractionSettlement } from "../lib/post-detail-interactions.ts";
import type { Post } from "../types/index.ts";

type PostDetailThreadOptions = {
  routePostId: Accessor<string | undefined>;
  isMounted: () => boolean;
  getFeedPost: (apId: string) => Post | undefined;
  beforeLoad: () => void;
  clearError: () => void;
  reportLoadMoreError: () => void;
};

type PostPatch = (post: Post) => Post;
type ThreadRow = "main" | "reply";

const replaceInteractionFields = (
  old: Post,
  fresh: Post,
  kind: Exclude<InteractionSettlement["kind"], "delete">,
): Post =>
  kind === "like"
    ? { ...old, liked: fresh.liked, like_count: fresh.like_count }
    : kind === "repost"
      ? {
          ...old,
          reposted: fresh.reposted,
          announce_count: fresh.announce_count,
        }
      : { ...old, bookmarked: fresh.bookmarked };

export function usePostDetailThread({
  routePostId,
  isMounted,
  getFeedPost,
  beforeLoad,
  clearError,
  reportLoadMoreError,
}: PostDetailThreadOptions) {
  const [post, setPost] = createSignal<Post | null>(null);
  const [replyTarget, setReplyTarget] = createSignal<{
    requested: string;
    canonical: string;
  } | null>(null);
  const [replies, setReplies] = createSignal<Post[]>([]);
  const [repliesCursor, setRepliesCursor] = createSignal<string | null>(null);
  const [repliesHasMore, setRepliesHasMore] = createSignal(false);
  const [loadingMoreReplies, setLoadingMoreReplies] = createSignal(false);
  const [loading, setLoading] = createSignal(true);
  // Network failures offer a retry. A missing post has its own view, and
  // a replies-only failure keeps the loaded post visible.
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [repliesFailed, setRepliesFailed] = createSignal(false);
  // Bumping this re-runs the load effect for the current post (retry).
  const [reloadKey, setReloadKey] = createSignal(0);
  const retryLoad = () => setReloadKey((k) => k + 1);

  // Generation guard: a fast post→post navigation must not let a slow prior
  // load land its post/replies under the new post.
  let loadGeneration = 0;
  let feedPostAtLoad: Post | undefined;
  createEffect(() => {
    const postId = routePostId();
    reloadKey();
    if (!postId) return;

    const decodedPostId = decodeApIdParam(postId);
    const gen = ++loadGeneration;
    beforeLoad();
    setPost(null);
    if (untrack(replyTarget)?.requested !== decodedPostId) setReplyTarget(null);
    setReplies([]);
    // Pagination belongs to this post/load, not the previous generation.
    setRepliesCursor(null);
    setRepliesHasMore(false);
    setLoadingMoreReplies(false);
    clearError();
    setLoadFailed(false);
    setRepliesFailed(false);
    setLoading(true);

    feedPostAtLoad = getFeedPost(decodedPostId);
    Promise.allSettled([fetchPost(decodedPostId), fetchReplies(decodedPostId)])
      .then(([postResult, repliesResult]) => {
        if (
          !isMounted() ||
          gen !== loadGeneration ||
          decodeApIdParam(routePostId()) !== decodedPostId
        )
          return;
        if (postResult.status === "rejected") {
          const e = postResult.reason;
          console.error("Failed to load post:", e);
          if (!(e instanceof ApiError && e.status === 404)) {
            setLoadFailed(true);
          }
          return;
        }
        setReplyTarget({
          requested: decodedPostId,
          canonical: postResult.value.ap_id,
        });
        setPost(postResult.value);
        if (repliesResult.status === "rejected") {
          console.error("Failed to load replies:", repliesResult.reason);
          setRepliesFailed(true);
          return;
        }
        setReplies(repliesResult.value.replies);
        setRepliesCursor(repliesResult.value.nextCursor);
        setRepliesHasMore(repliesResult.value.hasMore);
      })
      .finally(() => {
        if (gen === loadGeneration) setLoading(false);
      });
  });

  // Append the next page of replies. Guarded against a post→post navigation
  // mid-flight (capture the load generation) and deduped by ap_id.
  const loadMoreReplies = async () => {
    const cursor = repliesCursor();
    if (loadingMoreReplies() || !repliesHasMore() || !cursor) return;
    const decodedPostId = decodeApIdParam(routePostId());
    const gen = loadGeneration;
    setLoadingMoreReplies(true);
    try {
      const next = await fetchReplies(decodedPostId, { before: cursor });
      if (gen !== loadGeneration) return;
      setReplies((prev) => {
        const seen = new Set(prev.map((r) => r.ap_id));
        return [...prev, ...next.replies.filter((r) => !seen.has(r.ap_id))];
      });
      setRepliesCursor(next.nextCursor);
      setRepliesHasMore(next.hasMore);
    } catch (e) {
      console.error("Failed to load more replies:", e);
      if (gen === loadGeneration) reportLoadMoreError();
    } finally {
      if (gen === loadGeneration) setLoadingMoreReplies(false);
    }
  };

  // A same-ID reload retires the previous load as well. The captured feed row
  // identifies the snapshot that existed before the detail read started.
  const captureLoad = () => {
    const generation = loadGeneration;
    return {
      isCurrent: () => loadGeneration === generation,
      feedPostAtLoad,
    };
  };

  const patchVisiblePost = (
    apId: string,
    patch: PostPatch,
    row?: ThreadRow,
  ) => {
    const update = (current: Post) =>
      current.ap_id === apId ? patch(current) : current;
    if (row !== "reply") {
      setPost((current) => (current ? update(current) : current));
    }
    if (row !== "main") setReplies((current) => current.map(update));
  };

  const capturePostProjection = (
    targetId: string,
    parentId: string | undefined,
    row: ThreadRow = "main",
  ) => {
    const { isCurrent } = captureLoad();
    const isVisible = () =>
      isMounted() && isCurrent() && post()?.ap_id === parentId;
    return {
      isVisible,
      patch: (update: PostPatch) => {
        if (!isVisible()) return false;
        patchVisiblePost(targetId, update, row);
        return true;
      },
    };
  };

  const findInteractionTarget = (settlement: InteractionSettlement) => {
    const routeId = decodeApIdParam(routePostId());
    if (routeId !== settlement.targetId && routeId !== settlement.parentId)
      return null;
    if (settlement.kind === "delete") {
      retryLoad();
      return null;
    }
    const kind = settlement.kind;
    if (loading() || !post()) {
      retryLoad();
      return null;
    }
    const { targetId, parentId } = settlement;
    const currentId = post()?.ap_id;
    const isMain = currentId === targetId;
    if (
      !isMain &&
      (currentId !== parentId ||
        !replies().some((reply) => reply.ap_id === targetId))
    )
      return null;
    const { isCurrent } = captureLoad();
    return {
      isCurrent,
      apply: (fresh: Post) =>
        patchVisiblePost(
          targetId,
          (old) => replaceInteractionFields(old, fresh, kind),
          isMain ? "main" : "reply",
        ),
    };
  };

  const removeReply = (apId: string) => {
    if (!replies().some((reply) => reply.ap_id === apId)) return false;
    setReplies((current) => current.filter((reply) => reply.ap_id !== apId));
    const current = post();
    if (current) {
      setPost({
        ...current,
        reply_count: Math.max(0, current.reply_count - 1),
      });
    }
    return true;
  };

  const captureReplyProjection = (target: Post) => {
    const { isCurrent, feedPostAtLoad } = captureLoad();
    const isVisible = (sameScope: () => boolean) =>
      isMounted() &&
      sameScope() &&
      isCurrent() &&
      post()?.ap_id === target.ap_id;
    return {
      feedPostAtLoad,
      isVisible,
      appendIfVisible: (newReply: Post, sameScope: () => boolean) => {
        if (!isVisible(sameScope)) return false;
        // An existing row still counts as a visible acknowledgement.
        if (replies().some((reply) => reply.ap_id === newReply.ap_id))
          return true;
        setReplies((prev) => [...prev, newReply]);
        setPost((prev) =>
          prev
            ? {
                ...prev,
                reply_count:
                  prev.reply_count === target.reply_count
                    ? prev.reply_count + 1
                    : prev.reply_count,
              }
            : null,
        );
        return true;
      },
    };
  };

  return {
    post,
    replies,
    replyTarget,
    loading,
    loadFailed,
    repliesFailed,
    repliesHasMore,
    loadingMoreReplies,
    retryLoad,
    loadMoreReplies,
    patchVisiblePost,
    capturePostProjection,
    findInteractionTarget,
    captureReplyProjection,
    removeReply,
  };
}
