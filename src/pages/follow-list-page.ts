import { fetchFollowers, fetchFollowing } from "../lib/api.ts";
import type { Actor } from "../types/index.ts";

export type FollowListDirection = "following" | "followers";
type FollowListPage = Awaited<ReturnType<typeof fetchFollowing>>;

const FOLLOW_LIST_PAGE_SIZE = 50;

export function fetchFollowListPage(
  direction: FollowListDirection,
  actorId: string,
  offset: number,
) {
  const fetchPage = direction === "followers" ? fetchFollowers : fetchFollowing;
  return fetchPage(actorId, { limit: FOLLOW_LIST_PAGE_SIZE, offset });
}

export function appendFollowListPage(previous: Actor[], page: FollowListPage) {
  // Only exclude actors already visible before this page arrived.
  const priorIds = new Set(previous.map((actor) => actor.ap_id));
  return [
    ...previous,
    ...page.actors.filter((actor) => !priorIds.has(actor.ap_id)),
  ];
}
