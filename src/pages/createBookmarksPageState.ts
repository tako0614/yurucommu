import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import { useAtom, useAtomValue, useSetAtom } from "solid-jotai";
import { createBookmarksState } from "../atoms/bookmarks.ts";
import { togglePostListLikeAtom, unbookmarkPostAtom } from "../atoms/posts.ts";
import type { Translate } from "../lib/i18n.tsx";
import type { Post } from "../types/index.ts";

export function createBookmarksPageState(
  currentActorApId: Accessor<string | undefined>,
  t: Translate,
) {
  const bookmarks = createBookmarksState();
  const [posts, setPosts] = useAtom(bookmarks.posts);
  const loading = useAtomValue(bookmarks.loading);
  const hasMore = useAtomValue(bookmarks.hasMore);
  const loadingMore = useAtomValue(bookmarks.loadingMore);
  const loadError = useAtomValue(bookmarks.loadError);
  const [error, setError] = useAtom(bookmarks.error);
  const loadBookmarks = useSetAtom(bookmarks.load);
  const loadMore = useSetAtom(bookmarks.loadMore);
  const disposeBookmarks = useSetAtom(bookmarks.dispose);
  const togglePostListLike = useSetAtom(togglePostListLikeAtom);
  const unbookmarkPost = useSetAtom(unbookmarkPostAtom);
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    disposeBookmarks();
  });
  const clearError = () => setError(null);

  onMount(() => {
    loadBookmarks();
  });

  const handleLike = async (post: Post) => {
    try {
      await togglePostListLike(post, setPosts);
    } catch (e) {
      console.error("Failed to toggle like:", e);
      setError(t("common.error"));
    }
  };

  const [pendingUnbookmark, setPendingUnbookmark] = createSignal<string | null>(
    null,
  );

  // Guard against a double-tap firing two DELETEs for the same post.
  const unbookmarkInFlight = new Set<string>();
  const handleUnbookmark = async (postApId: string) => {
    if (unbookmarkInFlight.has(postApId)) return;
    const actorApId = currentActorApId();
    if (!actorApId) return;
    unbookmarkInFlight.add(postApId);
    try {
      const confirmed = await unbookmarkPost(postApId);
      if (!disposed && confirmed) {
        setPosts((prev) => prev.filter((p) => p.ap_id !== postApId));
      }
    } catch (e) {
      if (disposed || currentActorApId() !== actorApId) return;
      console.error("Failed to unbookmark:", e);
      setError(t("common.error"));
    } finally {
      unbookmarkInFlight.delete(postApId);
    }
  };

  const confirmUnbookmark = () => {
    const apId = pendingUnbookmark();
    setPendingUnbookmark(null);
    if (apId) void handleUnbookmark(apId);
  };

  return {
    posts,
    loading,
    hasMore,
    loadingMore,
    loadError,
    error,
    clearError,
    loadBookmarks,
    loadMore,
    handleLike,
    unbookmarkOpen: () => pendingUnbookmark() !== null,
    stageUnbookmark: (apId: string) => setPendingUnbookmark(apId),
    confirmUnbookmark,
    cancelUnbookmark: () => setPendingUnbookmark(null),
  };
}
