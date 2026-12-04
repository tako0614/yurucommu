import { feedItemKey, type Post, type PostWithRepost } from "../types/index.ts";
import { preserveNewerPostEdit } from "./post-edit-projection.ts";

export type HomeFeedHeadAcknowledgement = { post: Post; shown: boolean };

// A boost entry (forward-compat, see PostWithRepost) sorts at the ANNOUNCE's
// timestamp on the server, so its sort key uses repost_published when present
// — identical to `published` for every entry the current server emits.
export const feedEntryOrderKey = (p: Post): string =>
  `${(p as PostWithRepost).repost_published ?? p.published} ${p.ap_id}`;

function compareNewestFirst(left: Post, right: Post): number {
  return feedEntryOrderKey(left) > feedEntryOrderKey(right)
    ? -1
    : feedEntryOrderKey(left) < feedEntryOrderKey(right)
      ? 1
      : 0;
}

export function newestFeedEntryOrderKey(rows: readonly Post[]): string | null {
  return rows.reduce<string | null>((newest, post) => {
    const key = feedEntryOrderKey(post);
    return newest === null || key > newest ? key : newest;
  }, null);
}

export function selectFreshHomeFeedEntries(
  head: Post[],
  knownIds: ReadonlySet<string>,
  watermark: string | null,
  isDeleted: (post: Post) => boolean,
): Post[] {
  return head.filter(
    (post) =>
      !isDeleted(post) &&
      !knownIds.has(feedItemKey(post)) &&
      (watermark === null || feedEntryOrderKey(post) > watermark),
  );
}

export function mergeStagedHomeFeedEntries(
  fresh: Post[],
  prev: Post[],
): Post[] {
  const prevIds = new Set(prev.map(feedItemKey));
  const merged = [
    ...fresh.filter((p) => !prevIds.has(feedItemKey(p))),
    ...prev,
  ];
  // Concurrent polls can return partially different head windows. Keep
  // their union in server key order even if the older snapshot settles
  // last; the first applied entry also owns the watermark advancement.
  merged.sort(compareNewestFirst);
  // Bound the staged buffer so a busy timeline can't grow it unbounded.
  return merged.slice(0, 100);
}

export function excludeVisibleHomeFeedEntries(
  pending: Post[],
  current: Post[],
): Post[] {
  // Feed-ENTRY identity, so a staged boost is not dropped just because the
  // boosted post is already visible (they are distinct feed entries).
  const currentIds = new Set(current.map(feedItemKey));
  return pending.filter((p) => !currentIds.has(feedItemKey(p)));
}

export function reconcileHomeFeedHead(
  server: Post[],
  current: Post[],
  window: { acknowledged: readonly HomeFeedHeadAcknowledgement[] },
  deleted: ReadonlySet<string>,
  limit: number,
): Post[] {
  const currentRows = new Map(current.map((post) => [feedItemKey(post), post]));
  const acknowledged = new Map<string, Post>();
  const displayed = new Set<string>();
  const removed = new Set<string>();
  for (const entry of window.acknowledged) {
    const key = feedItemKey(entry.post);
    const visible = currentRows.get(key);
    if (deleted.has(entry.post.ap_id) || (entry.shown && !visible)) {
      removed.add(key);
    } else {
      acknowledged.set(key, visible ?? entry.post);
      if (visible) displayed.add(key);
    }
  }
  const seen = new Set<string>();
  const merged: Post[] = [];
  for (const post of server) {
    const key = feedItemKey(post);
    if (seen.has(key) || removed.has(key) || deleted.has(post.ap_id)) continue;
    seen.add(key);
    // Keep server order and the normal create acknowledgement projection.
    const row = displayed.has(key) ? acknowledged.get(key)! : post;
    const visible = currentRows.get(key);
    merged.push(preserveNewerPostEdit(row, visible));
  }
  const missing = [...acknowledged].filter(([key]) => !seen.has(key));
  missing.sort(([, left], [, right]) => compareNewestFirst(left, right));
  for (const [, post] of missing) {
    const position = merged.findIndex(
      (row) => feedEntryOrderKey(row) < feedEntryOrderKey(post),
    );
    merged.splice(position < 0 ? merged.length : position, 0, post);
  }
  return merged.slice(0, limit);
}
