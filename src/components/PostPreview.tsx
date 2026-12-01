import { A, useNavigate } from "@solidjs/router";
import { formatRelativeTime } from "../lib/datetime.ts";
import { useI18n } from "../lib/i18n.tsx";
import type { Post } from "../types/index.ts";
import { PostContent } from "./PostContent.tsx";

function postHref(apId: string) {
  return `/post/${encodeURIComponent(apId)}`;
}

export function PostTimestampLink(props: {
  post: Pick<Post, "ap_id" | "author" | "published">;
}) {
  const { t, language } = useI18n();
  const time = () =>
    formatRelativeTime(props.post.published, { locale: language() });

  return (
    <A
      href={postHref(props.post.ap_id)}
      aria-label={t("posts.openPost")
        .replace("{time}", time)
        .replace(
          "{author}",
          () => props.post.author.name || props.post.author.preferred_username,
        )}
      class="text-neutral-500 text-sm shrink-0 whitespace-nowrap hover:underline"
    >
      <time dateTime={props.post.published}>{time()}</time>
    </A>
  );
}

export function PostPreviewBody(props: {
  post: Pick<Post, "ap_id" | "content" | "summary">;
  class?: string;
}) {
  const navigate = useNavigate();
  const openPost = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      (event.target instanceof Element && event.target.closest("a, button")) ||
      window.getSelection()?.type === "Range"
    )
      return;
    navigate(postHref(props.post.ap_id));
  };

  return (
    <div class={`cursor-pointer ${props.class ?? ""}`} onClick={openPost}>
      <PostContent
        content={props.post.content}
        summary={props.post.summary}
        class="text-[15px] text-neutral-200"
      />
    </div>
  );
}
