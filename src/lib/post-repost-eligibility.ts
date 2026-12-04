import type { Post } from "../types/index.ts";

// A repost is an Announce to Public. Match the server eligibility rule so the
// UI only offers reposts for public or unlisted posts outside communities.
export function isRepostable(
  post: Pick<Post, "visibility" | "community_ap_id">,
): boolean {
  return (
    (post.visibility === "public" || post.visibility === "unlisted") &&
    !post.community_ap_id
  );
}
