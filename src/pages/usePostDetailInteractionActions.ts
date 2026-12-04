import { onCleanup, type Accessor } from "solid-js";
import { useAtomValue, useSetAtom, type useStore } from "solid-jotai";
import {
  actorAtom,
  hostedUserAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import {
  acknowledgeDetailInteractionAtom,
  applyAcknowledgedDetailInteraction,
  getCachedTimelinePost,
} from "../atoms/feed-cache.ts";
import {
  beginPostBookmarkMutationAtom,
  settlePostBookmarkMutationAtom,
} from "../atoms/posts.ts";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import {
  bookmarkPost,
  fetchPost,
  likePost,
  repostPost,
  unlikePost,
  unbookmarkPost,
  unrepostPost,
} from "../lib/api.ts";
import type { Language, Translate } from "../lib/i18n.tsx";
import { createPostDetailInteractions } from "../lib/post-detail-interactions.ts";
import { classifyWriteFailure } from "../lib/write-outcome.ts";
import type { Post } from "../types/index.ts";
import { capturePostDetailWriteScope } from "./usePostDetailReply.ts";
import type { usePostDetailThread } from "./usePostDetailThread.ts";

interface PostDetailInteractionActionsOptions {
  store: ReturnType<typeof useStore>;
  language: Accessor<Language>;
  t: Translate;
  setToasts: ToastWriter;
}

type InteractionThread = Pick<
  ReturnType<typeof usePostDetailThread>,
  "post" | "capturePostProjection" | "findInteractionTarget"
>;

export function usePostDetailInteractionActions({
  store,
  language,
  t,
  setToasts,
}: PostDetailInteractionActionsOptions) {
  const beginBookmarkMutation = useSetAtom(beginPostBookmarkMutationAtom);
  const settleBookmarkMutation = useSetAtom(settlePostBookmarkMutationAtom);
  const currentActor = useAtomValue(actorAtom);
  const currentInstance = useAtomValue(selectedInstanceIdAtom);
  const currentHostedUser = useAtomValue(hostedUserAtom);
  const acknowledgeFeedInteraction = useSetAtom(
    acknowledgeDetailInteractionAtom,
  );
  const interactions = createPostDetailInteractions(store, () => [
    currentActor()?.ap_id ?? null,
    currentInstance(),
    currentHostedUser()?.id ?? null,
  ]);
  const pendingInteraction = useAtomValue(interactions.pending);
  let mounted = true;
  let resolveDisposed: () => void = () => {};
  const disposed = new Promise<void>((resolve) => {
    resolveDisposed = resolve;
  });
  onCleanup(() => {
    mounted = false;
    resolveDisposed();
  });
  const isMounted = () => mounted;

  const captureInteractionScope = (path: string) => {
    try {
      const actorApId = store.get(actorAtom)?.ap_id;
      if (!actorApId || store.get(logoutBusyAtom)) return null;
      return capturePostDetailWriteScope(store, actorApId, path);
    } catch {
      return null;
    }
  };

  const reportInteractionRefreshFailure = () =>
    pushToast(
      setToasts,
      language() === "ja"
        ? "操作は受け付けられましたが、最新の投稿を取得できません。投稿を開き直して確認してください。"
        : "The action was accepted, but the post could not be refreshed. Reopen the post to check it.",
      { kind: "error", timeout: 0 },
    );
  const reportFeedInteractionConflict = (id: string) =>
    pushToast(
      setToasts,
      language() === "ja"
        ? `操作は受け付けられました。表示が更新されているため、最新状態は元の投稿を開き直して確認してください。 (${id})`
        : `The action was accepted. This post changed; reopen the original post to check its latest state. (${id})`,
      { kind: "info", timeout: 0 },
    );

  const reportInteractionError = (
    target: Post,
    action:
      | "posts.like"
      | "posts.unlike"
      | "posts.repost"
      | "posts.undoRepost"
      | "posts.bookmark"
      | "posts.removeBookmark"
      | "common.delete",
    failure: ReturnType<typeof classifyWriteFailure>,
  ) => {
    const username = target.author.username || target.author.preferred_username;
    const context = username ? ` @${username}` : "";
    const message =
      failure === "unconfirmed"
        ? language() === "ja"
          ? "結果を確認できません。すでに反映されている可能性があります。再操作する前に元の投稿を確認してください。"
          : "The result could not be confirmed. It may already have been applied. Check the original post before trying again."
        : t("common.error");
    pushToast(
      setToasts,
      `${t(action)}${context} (${target.ap_id}): ${message}`,
      { kind: "error", ...(failure === "unconfirmed" ? { timeout: 0 } : {}) },
    );
  };

  const observeThread = ({
    post,
    capturePostProjection,
    findInteractionTarget,
  }: InteractionThread) => {
    onCleanup(
      interactions.observe({
        isMounted,
        disposed,
        findTarget: findInteractionTarget,
        loadPost: fetchPost,
        reportRefreshFailure: reportInteractionRefreshFailure,
      }),
    );

    const toggleDetailInteraction = async (
      kind: "like" | "repost",
      targetPost: Post,
      isReply = false,
    ) => {
      if (interactions.isPending(kind, targetPost.ap_id)) return;
      const sameScope = captureInteractionScope(
        `/api/posts/${encodeURIComponent(targetPost.ap_id)}/${kind}`,
      );
      const isLike = kind === "like";
      const desiredState = () =>
        !(isLike ? targetPost.liked : targetPost.reposted);
      const actionLabel = (enabled: boolean) => {
        if (isLike) return enabled ? "posts.like" : "posts.unlike";
        return enabled ? "posts.repost" : "posts.undoRepost";
      };
      if (!sameScope) {
        reportInteractionError(
          targetPost,
          actionLabel(desiredState()),
          "rejected",
        );
        return;
      }
      const parentId = isLike ? post()?.ap_id : targetPost.ap_id;
      const projection = capturePostProjection(
        targetPost.ap_id,
        parentId,
        isReply ? "reply" : "main",
      );
      const enabled = desiredState();
      const originalTimelinePost = getCachedTimelinePost(
        store.get,
        targetPost.ap_id,
      );
      const patch = (p: Post) =>
        applyAcknowledgedDetailInteraction(p, kind, enabled);
      const attempt = interactions.begin(kind, targetPost.ap_id);
      if (!attempt) return;
      try {
        if (isLike) {
          if (enabled) await likePost(targetPost.ap_id);
          else await unlikePost(targetPost.ap_id);
        } else {
          if (enabled) await repostPost(targetPost.ap_id);
          else await unrepostPost(targetPost.ap_id);
        }
        if (!sameScope()) return;
        projection.patch(patch);
        if (
          acknowledgeFeedInteraction(
            targetPost.ap_id,
            kind,
            originalTimelinePost,
            enabled,
          )
        )
          reportFeedInteractionConflict(targetPost.ap_id);
        if (!projection.isVisible()) {
          const refreshParentId = isLike
            ? parentId || undefined
            : targetPost.ap_id;
          if (refreshParentId !== undefined)
            await interactions.notify({
              kind,
              targetId: targetPost.ap_id,
              parentId: refreshParentId,
              sameScope,
            });
        }
      } catch (e) {
        if (!sameScope()) return;
        console.error(
          isLike ? "Failed to toggle like:" : "Failed to toggle repost:",
          e,
        );
        reportInteractionError(
          targetPost,
          actionLabel(enabled),
          classifyWriteFailure(e),
        );
      } finally {
        interactions.finish(attempt);
      }
    };

    const handleRepost = () => {
      const currentPost = post();
      if (currentPost) return toggleDetailInteraction("repost", currentPost);
    };

    const handleLike = (targetPost: Post, isReply = false) =>
      toggleDetailInteraction("like", targetPost, isReply);

    const handleBookmark = async () => {
      const currentPost = post();
      const actorApId = store.get(actorAtom)?.ap_id;
      if (!currentPost || !actorApId) return;
      const bookmarked = !currentPost.bookmarked;
      const sameScope = captureInteractionScope(
        `/api/posts/${encodeURIComponent(currentPost.ap_id)}/bookmark`,
      );
      if (!sameScope) {
        reportInteractionError(
          currentPost,
          bookmarked ? "posts.bookmark" : "posts.removeBookmark",
          "rejected",
        );
        return;
      }
      const projection = capturePostProjection(
        currentPost.ap_id,
        currentPost.ap_id,
      );
      const attempt = interactions.begin("bookmark", currentPost.ap_id);
      if (!attempt) return;
      const mutation = beginBookmarkMutation({
        actorApId,
        apId: currentPost.ap_id,
        bookmarked,
      });
      if (!mutation) {
        interactions.finish(attempt);
        return;
      }
      let settled = false;
      try {
        if (bookmarked) await bookmarkPost(currentPost.ap_id);
        else await unbookmarkPost(currentPost.ap_id);
        if (!sameScope()) return;
        const result = settleBookmarkMutation({ mutation, success: true });
        settled = true;
        if (!result.current || !result.applied) return;
        if (!projection.patch((latest) => ({ ...latest, bookmarked }))) {
          await interactions.notify({
            kind: "bookmark",
            targetId: currentPost.ap_id,
            parentId: currentPost.ap_id,
            sameScope,
          });
        }
      } catch (e) {
        if (!sameScope()) return;
        console.error("Failed to toggle bookmark:", e);
        reportInteractionError(
          currentPost,
          bookmarked ? "posts.bookmark" : "posts.removeBookmark",
          classifyWriteFailure(e),
        );
      } finally {
        if (!settled) settleBookmarkMutation({ mutation, success: false });
        interactions.finish(attempt);
      }
    };

    return { handleLike, handleRepost, handleBookmark };
  };

  return {
    interactions,
    pendingInteraction,
    isMounted,
    observeThread,
    captureInteractionScope,
    reportInteractionError,
  };
}
