import { createSignal, type Accessor } from "solid-js";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import { fetchActor, fetchActorPosts } from "../lib/api.ts";
import type { Translate } from "../lib/i18n.tsx";
import type { Actor, Post } from "../types/index.ts";

const PROFILE_POSTS_PAGE = 20;

interface ProfileReadWindowOptions {
  targetActorId: Accessor<string>;
  beforeLoad: () => void;
  onActorLoaded: (actor: Actor) => void;
  onLoadError: () => void;
  t: Translate;
  setToasts: ToastWriter;
}

export function createProfileReadWindow({
  targetActorId,
  beforeLoad,
  onActorLoaded,
  onLoadError,
  t,
  setToasts,
}: ProfileReadWindowOptions) {
  const [profile, setProfile] = createSignal<Actor | null>(null);
  const [posts, setPosts] = createSignal<Post[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [postsHasMore, setPostsHasMore] = createSignal(false);
  const [postsCursor, setPostsCursor] = createSignal<string | null>(null);
  const [loadingMorePosts, setLoadingMorePosts] = createSignal(false);

  // Generation guard: a fast profile→profile navigation must not let a slow
  // prior load overwrite the new one, and the id is captured ONCE so the actor
  // and its posts can't come from two different profiles (split-await mismatch).
  let profileLoadGen = 0;
  // Keep the requested route separate from the returned canonical Actor ID.
  let loadedProfileRouteId: string | null = null;
  const loadProfile = async () => {
    const id = targetActorId();
    const gen = ++profileLoadGen;
    loadedProfileRouteId = null;
    beforeLoad();
    setLoading(true);
    try {
      const profileData = await fetchActor(id);
      if (gen !== profileLoadGen) return;
      loadedProfileRouteId = id;
      setProfile(profileData);
      onActorLoaded(profileData);
      const postsData = await fetchActorPosts(id, {
        limit: PROFILE_POSTS_PAGE,
      });
      if (gen !== profileLoadGen) return;
      setPosts(postsData.posts);
      setPostsCursor(postsData.nextCursor);
      setPostsHasMore(postsData.hasMore);
    } catch (e) {
      if (gen !== profileLoadGen) return;
      console.error("Failed to load profile:", e);
      onLoadError();
    } finally {
      if (gen === profileLoadGen) setLoading(false);
    }
  };

  // Older posts: page back via the endpoint's composite (published, apId)
  // cursor — a bare published cursor skips posts that share a millisecond.
  const loadMorePosts = async () => {
    const before = postsCursor();
    if (loadingMorePosts() || !postsHasMore() || !before) return;
    // Same generation guard as loadProfile: if the user navigates to another
    // profile while this page-back is in flight, the targetActorId capture +
    // post ap_ids would NOT collide (disjoint per profile), so without this the
    // resolved older posts of the previous profile would be appended onto the
    // new profile and its cursor would clobber the new one.
    const gen = profileLoadGen;
    setLoadingMorePosts(true);
    try {
      const more = await fetchActorPosts(targetActorId(), {
        limit: PROFILE_POSTS_PAGE,
        before,
      });
      if (gen !== profileLoadGen) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.ap_id));
        return [...prev, ...more.posts.filter((p) => !seen.has(p.ap_id))];
      });
      setPostsCursor(more.nextCursor);
      setPostsHasMore(more.hasMore);
    } catch (e) {
      if (gen !== profileLoadGen) return;
      console.error("Failed to load more posts:", e);
      pushToast(setToasts, t("common.loadFailed"), { kind: "error" });
    } finally {
      if (gen === profileLoadGen) setLoadingMorePosts(false);
    }
  };

  const clearPosts = () => {
    setPosts([]);
    setPostsHasMore(false);
  };

  const captureVisit = ({ requireLoaded = false } = {}) => {
    const gen = profileLoadGen;
    const routeId = targetActorId();
    return () =>
      gen === profileLoadGen &&
      (!requireLoaded || loadedProfileRouteId === routeId) &&
      routeId === targetActorId();
  };

  return {
    profile,
    setProfile,
    posts,
    setPosts,
    loading,
    postsHasMore,
    loadingMorePosts,
    loadProfile,
    loadMorePosts,
    captureVisit,
    clearPosts,
    clearRows: () => {
      setProfile(null);
      clearPosts();
    },
    showLoading: () => setLoading(true),
    generation: () => profileLoadGen,
    invalidate: () => {
      profileLoadGen += 1;
    },
  };
}
