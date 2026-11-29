import { createSignal, type Accessor, type Setter } from "solid-js";
import { useAtomValue, type useStore } from "solid-jotai";
import {
  actorAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import { fetchFollowing, follow, likePost, unlikePost } from "../lib/api.ts";
import type { useI18n } from "../lib/i18n.tsx";
import { classifyWriteFailure } from "../lib/write-outcome.ts";
import type { Actor, Post } from "../types/index.ts";
import {
  beginSearchLike,
  endSearchLike,
  pendingSearchFollowsAtom,
  pendingSearchLikesAtom,
  rememberSearchFollowReceipt,
  searchFollowReceiptsAtom,
  searchLikeKey,
  settleSearchLikeWhenReady,
} from "./searchLikeFollowRegistry.ts";

type SearchActionStore = ReturnType<typeof useStore>;
type SearchLikeFollowActionsOptions = {
  store: SearchActionStore;
  actorId: string;
  searchPostsResult: Accessor<Post[]>;
  setSearchPostsResult: Setter<Post[]>;
  searchUsersResult: Accessor<Actor[]>;
  currentSearchGeneration: () => number;
  language: ReturnType<typeof useI18n>["language"];
  t: ReturnType<typeof useI18n>["t"];
  setToasts: ToastWriter;
};

// These actions keep the original row and search generation so a late write
// cannot apply to a replacement result. The Provider registry holds the lock.
export function createSearchLikeFollowActions({
  store,
  actorId,
  searchPostsResult,
  setSearchPostsResult,
  searchUsersResult,
  currentSearchGeneration,
  language,
  t,
  setToasts,
}: SearchLikeFollowActionsOptions) {
  const currentActor = useAtomValue(actorAtom);
  const currentInstance = useAtomValue(selectedInstanceIdAtom);
  const currentHostedUser = useAtomValue(hostedUserAtom);
  const pendingLikes = useAtomValue(pendingSearchLikesAtom);
  const pendingFollows = useAtomValue(pendingSearchFollowsAtom);
  const followReceipts = useAtomValue(searchFollowReceiptsAtom);
  // ap_ids with an in-flight follow request — guards the follow button against a
  // double-tap firing duplicate follow() calls.
  const isFollowInFlight = (id: string) => {
    currentActor();
    currentInstance();
    currentHostedUser();
    return pendingFollows().has(searchLikeKey(store, id));
  };
  const needsFollowConfirmation = (id: string) => {
    const receipts = followReceipts();
    return !!receipts?.sameScope() && receipts.targets.has(id);
  };
  // Follow requests awaiting remote approval are not accepted follows. Keep
  // their local display state by actor id across searches in this page.
  const [followPending, setFollowPending] = createSignal<Set<string>>(
    new Set(),
  );
  const isLikePending = (id: string) => {
    // Subscribe to identity changes as well as to the Provider's pending map.
    currentActor();
    currentInstance();
    currentHostedUser();
    return pendingLikes().has(searchLikeKey(store, id));
  };
  const [following, setFollowing] = createSignal<Actor[]>([]);
  let followAckVersion = 0;
  const followAcks = new Map<string, { version: number; actor: Actor }>();

  const loadFollowing = () => {
    const readVersion = followAckVersion;
    fetchFollowing(actorId)
      .then((data) => {
        const ids = new Set(data.actors.map((item) => item.ap_id));
        const newer = [...followAcks.values()]
          .filter(
            (ack) => ack.version > readVersion && !ids.has(ack.actor.ap_id),
          )
          .map((ack) => ack.actor);
        setFollowing([...data.actors, ...newer]);
      })
      .catch((e) => console.error("Failed to fetch following", e));
  };

  const handleLike = async (post: Post) => {
    const attempt =
      store.get(actorAtom)?.ap_id === actorId
        ? beginSearchLike(store, post.ap_id)
        : null;
    if (!attempt) {
      if (!isLikePending(post.ap_id))
        pushToast(
          setToasts,
          language() === "ja"
            ? `現在の利用者を確認できないため操作を開始できません。 (${post.ap_id})`
            : `The current user could not be verified, so the action was not started. (${post.ap_id})`,
          { kind: "error" },
        );
      return;
    }
    const gen = currentSearchGeneration();
    const wasLiked = post.liked;
    try {
      let failure: { error: unknown } | null = null;
      try {
        if (wasLiked) await unlikePost(post.ap_id);
        else await likePost(post.ap_id);
      } catch (error) {
        console.error("Failed to toggle like:", error);
        failure = { error };
      }
      await settleSearchLikeWhenReady(store, attempt.sameScope, () => {
        if (failure) {
          const rejected = classifyWriteFailure(failure.error) === "rejected";
          pushToast(
            setToasts,
            rejected
              ? language() === "ja"
                ? `操作は拒否されました。元の投稿を確認してください。 (${post.ap_id})`
                : `The action was rejected. Check the original post. (${post.ap_id})`
              : language() === "ja"
                ? `操作の結果を確認できません。再操作の前に元の投稿を確認してください。 (${post.ap_id})`
                : `The action outcome is unconfirmed. Check the original post before trying again. (${post.ap_id})`,
            { kind: "error", timeout: 0 },
          );
        } else if (
          gen === currentSearchGeneration() &&
          searchPostsResult().includes(post)
        ) {
          setSearchPostsResult((previous) =>
            previous.map((row) =>
              row === post
                ? {
                    ...row,
                    liked: !wasLiked,
                    like_count: Math.max(
                      0,
                      row.like_count + (wasLiked ? -1 : 1),
                    ),
                  }
                : row,
            ),
          );
        } else {
          pushToast(
            setToasts,
            language() === "ja"
              ? `操作は受け付けられました。元の投稿を開き直して最新状態を確認してください。 (${post.ap_id})`
              : `The action was accepted. Reopen the original post to check its latest state. (${post.ap_id})`,
            { kind: "info", timeout: 0 },
          );
        }
      });
    } finally {
      endSearchLike(store, attempt);
    }
  };

  const handleFollow = async (targetActor: Actor, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (
      isFollowInFlight(targetActor.ap_id) ||
      followPending().has(targetActor.ap_id) ||
      needsFollowConfirmation(targetActor.ap_id)
    ) {
      return;
    }
    const attempt =
      store.get(actorAtom)?.ap_id === actorId
        ? beginSearchLike(store, targetActor.ap_id, "follow")
        : null;
    if (!attempt) return;
    const gen = currentSearchGeneration();
    try {
      let outcome: { status: "accepted" | "pending" } | { error: unknown };
      try {
        const response = await follow(targetActor.ap_id);
        outcome =
          response &&
          (response.status === "accepted" || response.status === "pending")
            ? { status: response.status }
            : { error: new Error("unrecognized follow response") };
      } catch (error) {
        console.error("Failed to follow:", error);
        outcome = { error };
      }
      await settleSearchLikeWhenReady(store, attempt.sameScope, () => {
        if ("error" in outcome) {
          const rejected = classifyWriteFailure(outcome.error) === "rejected";
          if (!rejected)
            rememberSearchFollowReceipt(store, attempt, targetActor.ap_id);
          pushToast(
            setToasts,
            rejected
              ? language() === "ja"
                ? `フォローは拒否されました。元のプロフィールを確認してください。 (${targetActor.ap_id})`
                : `The follow was rejected. Check the original profile. (${targetActor.ap_id})`
              : language() === "ja"
                ? `フォローの結果を確認できません。再操作の前に元のプロフィールを確認してください。 (${targetActor.ap_id})`
                : `The follow outcome is unconfirmed. Check the original profile before trying again. (${targetActor.ap_id})`,
            { kind: "error", timeout: 0 },
          );
          return;
        }
        rememberSearchFollowReceipt(store, attempt, targetActor.ap_id);
        if (
          gen !== currentSearchGeneration() ||
          !searchUsersResult().includes(targetActor)
        ) {
          pushToast(
            setToasts,
            language() === "ja"
              ? `フォロー操作は受け付けられました。元のプロフィールで現在の状態を確認してください。 (${targetActor.ap_id})`
              : `The follow request was accepted. Check the original profile for its current state. (${targetActor.ap_id})`,
            { kind: "info", timeout: 0 },
          );
          return;
        }
        if (outcome.status === "pending") {
          setFollowPending((prev) => new Set(prev).add(targetActor.ap_id));
          pushToast(setToasts, t("profile.followRequested"), {
            kind: "success",
          });
          return;
        }
        setFollowPending((prev) => {
          const next = new Set(prev);
          next.delete(targetActor.ap_id);
          return next;
        });
        followAcks.set(targetActor.ap_id, {
          version: ++followAckVersion,
          actor: targetActor,
        });
        setFollowing((prev) =>
          prev.some((item) => item.ap_id === targetActor.ap_id)
            ? prev
            : [...prev, targetActor],
        );
      });
    } finally {
      endSearchLike(store, attempt);
    }
  };

  const isFollowing = (actorApId: string) =>
    following().some((f) => f.ap_id === actorApId);
  const isFollowPending = (actorApId: string) => followPending().has(actorApId);

  return {
    isFollowInFlight,
    needsFollowConfirmation,
    isLikePending,
    isFollowing,
    isFollowPending,
    loadFollowing,
    handleLike,
    handleFollow,
  };
}
