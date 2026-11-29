import type { Accessor, Setter } from "solid-js";
import type { ActorStories } from "../../../types/index.ts";
import {
  likeStory,
  shareStory,
  unlikeStory,
  voteOnStory,
} from "../../../lib/api.ts";
import type { Translate } from "../../../lib/i18n.tsx";

type Story = ActorStories["stories"][number];

interface StorySocialActionsOptions {
  currentStory: Accessor<Story | undefined>;
  currentActorStories: Accessor<ActorStories | undefined>;
  setLocalActorStories: Setter<ActorStories[]>;
  setToastMessage: Setter<string | null>;
  t: Translate;
}

/** Owns the viewer's story social mutations and their in-flight state. */
export function useStorySocialActions({
  currentStory,
  currentActorStories,
  setLocalActorStories,
  setToastMessage,
  t,
}: StorySocialActionsOptions) {
  const handleVote = async (storyApId: string, optionIndex: number) => {
    try {
      const result = await voteOnStory(storyApId, optionIndex);
      setLocalActorStories((prev) =>
        prev.map((group) => ({
          ...group,
          stories: group.stories.map((story) => {
            if (story.ap_id !== storyApId) return story;
            return {
              ...story,
              votes: result.votes,
              votes_total: result.total,
              user_vote: result.user_vote,
            };
          }),
        })),
      );
    } catch (err) {
      console.error("Failed to vote on story:", err);
      setToastMessage(t("common.error"));
    }
  };

  // Guard against a double-tap firing two like/unlike requests off the same
  // stale `story.liked` baseline (the server is idempotent, but two requests
  // race a transient flicker).
  let likeInFlight = false;
  const handleLike = async () => {
    const story = currentStory();
    if (!story || likeInFlight) return;
    likeInFlight = true;
    try {
      const result = story.liked
        ? await unlikeStory(story.ap_id)
        : await likeStory(story.ap_id);
      setLocalActorStories((prev) =>
        prev.map((group) => ({
          ...group,
          stories: group.stories.map((s) =>
            s.ap_id === story.ap_id
              ? { ...s, liked: result.liked, like_count: result.like_count }
              : s,
          ),
        })),
      );
    } catch (err) {
      console.error("Failed to toggle story like:", err);
      setToastMessage(t("common.error"));
    } finally {
      likeInFlight = false;
    }
  };

  const handleShare = async () => {
    const story = currentStory();
    if (!story) return;
    const shareUrl = story.ap_id;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${
            currentActorStories()?.actor?.name ||
            currentActorStories()?.actor?.preferred_username ||
            "Story"
          }`,
          url: shareUrl,
        });
        try {
          const result = await shareStory(story.ap_id);
          setLocalActorStories((prev) =>
            prev.map((group) => ({
              ...group,
              stories: group.stories.map((s) =>
                s.ap_id === story.ap_id
                  ? { ...s, share_count: result.share_count }
                  : s,
              ),
            })),
          );
        } catch (err) {
          console.error("Failed to record story share:", err);
          setToastMessage(t("story.shareRecordFailed"));
        }
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setToastMessage(t("story.shareCopied"));
        try {
          const result = await shareStory(story.ap_id);
          setLocalActorStories((prev) =>
            prev.map((group) => ({
              ...group,
              stories: group.stories.map((s) =>
                s.ap_id === story.ap_id
                  ? { ...s, share_count: result.share_count }
                  : s,
              ),
            })),
          );
        } catch (err) {
          console.error("Failed to record story share:", err);
          setToastMessage(t("story.shareRecordFailed"));
        }
      } else {
        // No Web Share and no Clipboard API: surface a message rather than
        // leaving the Share button a silent dead no-op.
        setToastMessage(t("story.shareUnavailable"));
      }
    } catch (err) {
      // A user dismissing the native share sheet rejects with AbortError —
      // that's a cancel, not a failure, so don't show an error toast for it.
      if (err instanceof Error && err.name === "AbortError") return;
      console.error("Failed to share story:", err);
      setToastMessage(t("story.shareFailed"));
    }
  };

  return { handleVote, handleLike, handleShare };
}
