import type { Post } from "@takosjp/yurucommu-api";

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

export function applyPostEdit(post: Post, edit: PostEditResult): Post {
  return { ...post, ...edit };
}

// A head response may predate a confirmed edit. Keep the response's other
// fields when the visible edit is strictly newer.
export function preserveNewerPostEdit(row: Post, visible?: Post): Post {
  if (
    visible?.edited_at &&
    Date.parse(visible.edited_at) > Date.parse(row.edited_at ?? row.published)
  ) {
    return {
      ...row,
      content: visible.content,
      summary: visible.summary,
      edited_at: visible.edited_at,
    };
  }
  return row;
}
