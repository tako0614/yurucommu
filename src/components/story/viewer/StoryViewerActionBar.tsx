import { createSignal, Show } from "solid-js";
import { useI18n } from "../../../lib/i18n.tsx";
import { isComposingKey } from "../../../lib/ime.ts";

interface StoryViewerActionBarProps {
  isLiked: boolean;
  placeholder: string;
  sendLabel: string;
  // Send the typed text as a direct message to the story author. Resolves to
  // `true` on success so the input can clear. When omitted (e.g. own story),
  // the reply input is hidden entirely.
  onReply?: (text: string) => Promise<boolean>;
  // Fired when the reply input gains/loses focus so the viewer can pause
  // playback while a draft is being typed (and bind the reply target).
  onReplyFocusChange?: (focused: boolean) => void;
  onLike: () => void;
  onShare: () => void;
}

export function StoryViewerActionBar(props: StoryViewerActionBarProps) {
  const { t } = useI18n();
  const [reply, setReply] = createSignal("");
  const [sending, setSending] = createSignal(false);

  const hasText = () => reply().trim().length > 0;

  const submit = async () => {
    const text = reply().trim();
    if (!text || sending() || !props.onReply) return;
    setSending(true);
    try {
      const ok = await props.onReply(text);
      if (ok) setReply("");
    } finally {
      setSending(false);
    }
  };

  return (
    <div class="absolute bottom-0 left-0 right-0 z-20 p-4 flex items-center gap-3 touch-none">
      <Show when={props.onReply}>
        {/* The field's focus shows on the pill itself; its own outline drew a
            square inside it. Only for the field: the send button inside
            keeps its own outline, without a second accent frame around it. */}
        <div class="flex-1 min-w-0 flex items-center gap-2 border border-white/40 rounded-full px-4 has-[input:focus-visible]:border-accent has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-accent">
          <input
            type="text"
            enterkeyhint="send"
            value={reply()}
            placeholder={props.placeholder}
            aria-label={props.placeholder}
            disabled={sending()}
            class="flex-1 min-w-0 min-h-11 md:min-h-0 py-2.5 md:py-2 select-text bg-transparent text-white placeholder-white/50 text-sm outline-none disabled:opacity-50"
            onInput={(e) => setReply(e.currentTarget.value)}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onFocus={() => props.onReplyFocusChange?.(true)}
            onBlur={() => props.onReplyFocusChange?.(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !isComposingKey(e)) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          {/* Appears once there is something to send, with the DM composer's
              send icon. An always-present disabled button left a 320px screen too
              narrow for the placeholder (「メッセージを送信.」), and its faded
              up-pointing plane read as a warning sign. */}
          <Show when={hasText() || sending()}>
            <button
              type="button"
              class="-mr-2 flex min-h-11 min-w-11 md:min-h-0 md:min-w-0 shrink-0 items-center justify-center rounded-full p-2 text-white/80 hover:text-white transition-colors disabled:opacity-40"
              disabled={sending()}
              onClick={(e) => {
                e.stopPropagation();
                void submit();
              }}
              aria-label={props.sendLabel}
            >
              <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
              </svg>
            </button>
          </Show>
        </div>
      </Show>
      {/* Without a reply field (your own story), keep like/share on the right:
          the insights button sits over the bar's left edge. */}
      <Show when={!props.onReply}>
        <div class="flex-1" />
      </Show>
      <button
        class={`p-2 transition-colors ${
          props.isLiked ? "text-red-400" : "text-white hover:text-red-400"
        }`}
        onClick={(e) => {
          e.stopPropagation();
          props.onLike();
        }}
        aria-label={
          props.isLiked ? t("story.unlikeStory") : t("story.likeStory")
        }
      >
        <svg
          class="w-7 h-7"
          fill={props.isLiked ? "currentColor" : "none"}
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width={2}
            d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
          />
        </svg>
      </button>
      <button
        class="p-2 text-white hover:text-white/70 transition-colors"
        onClick={(e) => {
          e.stopPropagation();
          props.onShare();
        }}
        aria-label={t("story.shareStory")}
      >
        <svg
          class="w-7 h-7"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width={2}
            d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
          />
        </svg>
      </button>
    </div>
  );
}
