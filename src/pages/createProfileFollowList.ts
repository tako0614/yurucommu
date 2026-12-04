import { createSignal, type Accessor } from "solid-js";
import { fetchFollowers, fetchFollowing } from "../lib/api.ts";
import type { Translate } from "../lib/i18n.tsx";
import type { Actor } from "../types/index.ts";

const FOLLOW_MODAL_PAGE = 50;
type FollowListType = "followers" | "following";

export function createProfileFollowList(
  targetActorId: Accessor<string>,
  profileGeneration: Accessor<number>,
  t: Translate,
) {
  const [showFollowModal, setShowFollowModal] =
    createSignal<FollowListType | null>(null);
  const [followModalActors, setFollowModalActors] = createSignal<Actor[]>([]);
  const [followModalLoading, setFollowModalLoading] = createSignal(false);
  const [followModalHasMore, setFollowModalHasMore] = createSignal(false);
  const [followModalLoadingMore, setFollowModalLoadingMore] =
    createSignal(false);
  const [followModalError, setFollowModalError] = createSignal<string | null>(
    null,
  );

  // A modal opening owns both its first page and pagination. Closing, retrying
  // or reloading the profile retires that ownership even if the actor/type is
  // the same when an old request eventually settles.
  let followModalGen = 0;
  const invalidateFollowModal = () => {
    followModalGen += 1;
  };

  const hideFollowModal = () => setShowFollowModal(null);

  const closeFollowModal = () => {
    invalidateFollowModal();
    hideFollowModal();
    setFollowModalActors([]);
    setFollowModalHasMore(false);
    setFollowModalLoading(false);
    setFollowModalLoadingMore(false);
    setFollowModalError(null);
  };

  const beginRequest = (type: FollowListType) => {
    const target = targetActorId();
    const profileGen = profileGeneration();
    const gen = ++followModalGen;
    return {
      target,
      isCurrent: () =>
        gen === followModalGen &&
        profileGen === profileGeneration() &&
        target === targetActorId() &&
        type === showFollowModal(),
    };
  };

  const openFollowModal = async (type: FollowListType) => {
    const { target, isCurrent } = beginRequest(type);
    setShowFollowModal(type);
    setFollowModalLoading(true);
    setFollowModalLoadingMore(false);
    setFollowModalActors([]);
    setFollowModalHasMore(false);
    setFollowModalError(null);
    try {
      const fetcher = type === "followers" ? fetchFollowers : fetchFollowing;
      const data = await fetcher(target, {
        limit: FOLLOW_MODAL_PAGE,
        offset: 0,
      });
      if (!isCurrent()) return;
      setFollowModalActors(data.actors);
      setFollowModalHasMore(data.hasMore);
    } catch (e) {
      if (!isCurrent()) return;
      console.error(`Failed to load ${type}:`, e);
      // Surface the failure instead of letting the modal show a false
      // "no followers yet" empty state.
      setFollowModalError(t("common.loadFailed"));
    } finally {
      if (isCurrent()) setFollowModalLoading(false);
    }
  };

  // Append the next page in the open follow modal (offset = current length),
  // deduping by ap_id so the >50 entries are reachable, not just the first page.
  const loadMoreFollowModal = async () => {
    const type = showFollowModal();
    if (
      !type ||
      followModalLoading() ||
      followModalLoadingMore() ||
      !followModalHasMore()
    )
      return;
    const { target, isCurrent } = beginRequest(type);
    setFollowModalLoadingMore(true);
    try {
      const fetcher = type === "followers" ? fetchFollowers : fetchFollowing;
      const data = await fetcher(target, {
        limit: FOLLOW_MODAL_PAGE,
        offset: followModalActors().length,
      });
      if (!isCurrent()) return;
      setFollowModalActors((prev) => {
        const seen = new Set(prev.map((a) => a.ap_id));
        return [...prev, ...data.actors.filter((a) => !seen.has(a.ap_id))];
      });
      setFollowModalHasMore(data.hasMore);
    } catch (e) {
      if (!isCurrent()) return;
      console.error(`Failed to load more ${type}:`, e);
      setFollowModalError(t("common.loadFailed"));
    } finally {
      if (isCurrent()) setFollowModalLoadingMore(false);
    }
  };

  const retryFollowModal = () => {
    const type = showFollowModal();
    if (type) void openFollowModal(type);
  };

  return {
    showFollowModal,
    followModalActors,
    followModalLoading,
    followModalHasMore,
    followModalLoadingMore,
    followModalError,
    openFollowModal,
    loadMoreFollowModal,
    retryFollowModal,
    closeFollowModal,
    hideFollowModal,
    invalidateFollowModal,
  };
}
