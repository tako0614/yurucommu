import { apiFetch, assertOk, normalizePost, type TimelinePage } from "./api.ts";

/**
 * Fetch the following-only home feed (GET /api/timeline/following).
 *
 * Product-owned adapter for the endpoint absent from the published SDK.
 * Mirrors `fetchTimeline` (transport, cursor and normalization semantics).
 */
export async function fetchFollowingTimeline(options?: {
  limit?: number;
  before?: string;
}): Promise<TimelinePage> {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.before) params.set("before", options.before);
  const query = params.toString() ? `?${params}` : "";
  const res = await apiFetch(`/api/timeline/following${query}`);
  await assertOk(res, "Failed to load timeline");
  const data = (await res.json()) as {
    posts?: Parameters<typeof normalizePost>[0][];
    next_cursor?: string | null;
    has_more?: boolean;
  };
  return {
    posts: (data.posts || []).map(normalizePost),
    nextCursor: data.next_cursor ?? null,
    hasMore: data.has_more ?? false,
  };
}
