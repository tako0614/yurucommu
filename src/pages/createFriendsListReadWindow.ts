import { createSignal, type Accessor } from "solid-js";
import type { Actor } from "../types/index.ts";
import {
  appendFollowListPage,
  fetchFollowListPage,
  type FollowListDirection,
} from "./follow-list-page.ts";

function createDirectionWindow() {
  const [rows, setRows] = createSignal<Actor[]>([]);
  const [hasMore, setHasMore] = createSignal(false);
  // The first page supplies the total for both the loaded and unloaded rows.
  const [total, setTotal] = createSignal(0);
  return { rows, setRows, hasMore, setHasMore, total, setTotal };
}

interface FriendsListReadWindowOptions {
  actorId: Accessor<string>;
  activeTab: Accessor<FollowListDirection>;
  loadFailedMessage: Accessor<string>;
}

export function createFriendsListReadWindow({
  actorId,
  activeTab,
  loadFailedMessage,
}: FriendsListReadWindowOptions) {
  const [error, setError] = createSignal<string | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const following = createDirectionWindow();
  const followers = createDirectionWindow();
  const windows = { following, followers };
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [loading, setLoading] = createSignal(true);

  const isEmpty = () =>
    following.rows().length === 0 && followers.rows().length === 0;
  const activeHasMore = () => windows[activeTab()].hasMore();

  const loadFriends = async () => {
    if (isEmpty()) setLoading(true);
    setLoadError(null);
    try {
      const [followingData, followersData] = await Promise.all([
        fetchFollowListPage("following", actorId(), 0),
        fetchFollowListPage("followers", actorId(), 0),
      ]);
      following.setRows(followingData.actors);
      followers.setRows(followersData.actors);
      following.setHasMore(followingData.hasMore);
      followers.setHasMore(followersData.hasMore);
      following.setTotal(followingData.total);
      followers.setTotal(followersData.total);
    } catch (e) {
      console.error("Failed to load friends:", e);
      setLoadError(loadFailedMessage());
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    if (loadingMore() || !activeHasMore()) return;
    const tab = activeTab();
    setLoadingMore(true);
    try {
      const tabWindow = windows[tab];
      const offset = tabWindow.rows().length;
      const page = await fetchFollowListPage(tab, actorId(), offset);
      tabWindow.setRows((previous) => appendFollowListPage(previous, page));
      tabWindow.setHasMore(page.hasMore);
    } catch (e) {
      console.error("Failed to load more friends:", e);
      setError(loadFailedMessage());
    } finally {
      setLoadingMore(false);
    }
  };

  return {
    error,
    clearError: () => setError(null),
    loadError,
    hasBlockingLoadError: () => Boolean(loadError()) && isEmpty(),
    loadFriends,
    loadMore,
    loading,
    loadingMore,
    activeHasMore,
    activeRows: () => windows[activeTab()].rows(),
    total: (tab: FollowListDirection) => windows[tab].total(),
  };
}
