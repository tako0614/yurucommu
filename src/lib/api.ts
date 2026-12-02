import type { Post } from "@takosjp/yurucommu-api";

export * from "@takosjp/yurucommu-api";

export type PostEdit = Pick<Post, "content" | "summary">;
export type PostEditResult = Pick<Post, "content" | "summary" | "edited_at">;
export type PostEditResponse = { post: PostEdit & { updated_at: string } };

export function projectPostEditAcknowledgement(
  post: PostEditResponse["post"],
): PostEditResult {
  // The SDK's editPost projection drops updated_at from the PATCH reply.
  return {
    content: post.content,
    summary: post.summary,
    edited_at: post.updated_at,
  };
}
