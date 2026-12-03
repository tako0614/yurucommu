import { For, Show } from "solid-js";
import { Actor, ActorStories } from "../../types/index.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { UserAvatar } from "../UserAvatar.tsx";
import { WordBreakText } from "../WordBreakText.tsx";

interface StoryBarProps {
  actor: Pick<Actor, "ap_id" | "icon_url" | "name" | "username">;
  actorStories: ActorStories[];
  loading?: boolean;
  /** Set when the stories fetch failed; shows an inline error + retry instead
   * of silently degrading to the empty "add story" state. */
  error?: string | null;
  onRetry?: () => void;
  onStoryClick: (actorStories: ActorStories, index: number) => void;
  onAddStory: () => void;
}

/**
 * The own-story label is 64px wide. WordBreakText keeps Japanese from breaking
 * mid-word ("あなたのス / トーリー"); this standalone label (outside any named
 * control) is read aloud from the sr-only copy as one string. Display names
 * keep the default wrapping (see WordBreakText).
 */
function OwnStoryLabel(props: { text: string }) {
  return (
    <>
      <span aria-hidden="true">
        <WordBreakText text={props.text} />
      </span>
      <span class="sr-only">{props.text}</span>
    </>
  );
}

const PlusIcon = () => (
  <svg
    class="w-3.5 h-3.5"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M12 4v16m8-8H4"
    />
  </svg>
);

export function StoryBar(props: StoryBarProps) {
  const { t } = useI18n();
  // Check if current user has any stories
  const myStories = () =>
    props.actorStories.find((as) => as.actor.ap_id === props.actor.ap_id);
  const hasMyStories = () => {
    const ms = myStories();
    return ms && ms.stories.length > 0;
  };

  // Other users' stories (excluding self)
  const otherStories = () =>
    props.actorStories.filter((as) => as.actor.ap_id !== props.actor.ap_id);

  return (
    <Show
      when={!props.loading}
      fallback={
        <div class="px-4 py-3 border-b border-neutral-800">
          <div class="flex gap-4 overflow-x-auto scrollbar-hide -m-1 p-1">
            <div class="flex flex-col items-center gap-1 flex-shrink-0">
              <div class="w-16 h-16 rounded-full bg-neutral-800 animate-pulse" />
              <div class="w-12 h-3 bg-neutral-800 rounded animate-pulse" />
            </div>
          </div>
        </div>
      }
    >
      <Show
        when={!props.error}
        fallback={
          <div class="px-4 py-3 border-b border-neutral-800">
            <div class="flex items-center gap-3 overflow-x-auto scrollbar-hide">
              <button
                onClick={props.onAddStory}
                class="flex flex-col items-center gap-1 flex-shrink-0 group"
                aria-label={t("story.addStory")}
              >
                <div class="relative">
                  <div class="w-16 h-16 rounded-full ring-2 ring-neutral-700 flex items-center justify-center">
                    {/* Decorative here and below: each button is named
                        (ストーリーを追加 / あなたのストーリーを見る / …), and the
                        avatar's alt repeated the name. */}
                    <UserAvatar
                      decorative
                      avatarUrl={props.actor.icon_url}
                      name={props.actor.name || props.actor.username}
                      size={60}
                    />
                  </div>
                  <div class="absolute -bottom-0.5 -right-0.5 w-5 h-5 bg-accent rounded-full flex items-center justify-center ring-2 ring-black">
                    <PlusIcon />
                  </div>
                </div>
              </button>
              <div class="flex flex-col items-start gap-1 min-w-0">
                <span class="text-xs text-neutral-400 line-clamp-1">
                  {props.error}
                </span>
                <Show when={props.onRetry}>
                  <button
                    type="button"
                    onClick={() => props.onRetry?.()}
                    class="inline-flex min-h-11 md:min-h-0 items-center text-xs text-accent hover:underline"
                  >
                    {t("common.retry")}
                  </button>
                </Show>
              </div>
            </div>
          </div>
        }
      >
        <Show
          when={props.actorStories.length > 0 || hasMyStories()}
          fallback={
            <div class="px-4 py-3 border-b border-neutral-800">
              <div class="flex gap-4 overflow-x-auto scrollbar-hide -m-1 p-1">
                <button
                  onClick={props.onAddStory}
                  class="flex flex-col items-center gap-1 flex-shrink-0 group"
                  aria-label={t("story.addStory")}
                >
                  <div class="relative">
                    <div class="w-16 h-16 rounded-full ring-2 ring-neutral-700 flex items-center justify-center">
                      <UserAvatar
                        decorative
                        avatarUrl={props.actor.icon_url}
                        name={props.actor.name || props.actor.username}
                        size={60}
                      />
                    </div>
                    <div class="absolute -bottom-0.5 -right-0.5 w-5 h-5 bg-accent rounded-full flex items-center justify-center ring-2 ring-black">
                      <PlusIcon />
                    </div>
                  </div>
                  <span class="w-16 text-center text-xs leading-tight text-neutral-400 line-clamp-2 break-keep wrap-anywhere">
                    <OwnStoryLabel text={t("story.addStory")} />
                  </span>
                </button>
              </div>
            </div>
          }
        >
          <div class="px-4 py-3 border-b border-neutral-800">
            <div class="flex gap-4 overflow-x-auto scrollbar-hide -m-2 p-2">
              {/* My story / Add story button (always first) */}
              <div class="flex flex-col items-center gap-1 flex-shrink-0">
                <div class="relative">
                  {/* Avatar - click to view stories if any */}
                  <button
                    type="button"
                    aria-label={
                      hasMyStories()
                        ? t("story.viewYourStory")
                        : t("story.addStory")
                    }
                    onClick={() => {
                      const ms = myStories();
                      if (hasMyStories() && ms) {
                        props.onStoryClick(ms, 0);
                      } else {
                        props.onAddStory();
                      }
                    }}
                    class={`w-16 h-16 rounded-full p-0.5 ${
                      hasMyStories() && myStories()
                        ? myStories()!.has_unviewed
                          ? "bg-gradient-to-tr from-accent to-accent"
                          : "bg-neutral-600"
                        : "ring-2 ring-neutral-700"
                    }`}
                  >
                    <div class="w-full h-full rounded-full bg-neutral-900 p-0.5">
                      <UserAvatar
                        decorative
                        avatarUrl={props.actor.icon_url}
                        name={props.actor.name || props.actor.username}
                        size={56}
                      />
                    </div>
                  </button>
                  {/* + button - always visible, always adds new story. 44px touch
                      hitbox on mobile wrapping the 28px visual badge. */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onAddStory();
                    }}
                    aria-label={t("story.addStory")}
                    title={t("story.addStory")}
                    class="group absolute -bottom-3 -right-3 flex h-11 w-11 items-center justify-center rounded-full md:-bottom-1 md:-right-1 md:h-7 md:w-7"
                  >
                    <span class="flex h-7 w-7 items-center justify-center rounded-full bg-accent ring-2 ring-neutral-900 transition-colors group-hover:brightness-110">
                      <PlusIcon />
                    </span>
                  </button>
                </div>
                <span class="w-16 text-center text-xs leading-tight text-neutral-400 line-clamp-2 break-keep wrap-anywhere">
                  <OwnStoryLabel
                    text={
                      hasMyStories()
                        ? t("story.yourStory")
                        : t("story.addStory")
                    }
                  />
                </span>
              </div>

              {/* Other users' stories */}
              <For each={otherStories()}>
                {(as, idx) => (
                  <button
                    onClick={() => props.onStoryClick(as, idx())}
                    aria-label={
                      t("story.viewStoryFrom").replace(
                        "{name}",
                        as.actor.name || as.actor.preferred_username,
                      ) +
                      (as.has_unviewed ? ` · ${t("story.newStoryBadge")}` : "")
                    }
                    class="flex flex-col items-center gap-1 flex-shrink-0 group"
                  >
                    <div
                      class={`w-16 h-16 rounded-full p-0.5 ${
                        as.has_unviewed
                          ? "bg-gradient-to-tr from-accent to-accent"
                          : "bg-neutral-600"
                      }`}
                    >
                      <div class="w-full h-full rounded-full bg-neutral-900 p-0.5">
                        <UserAvatar
                          decorative
                          avatarUrl={as.actor.icon_url}
                          name={as.actor.name || as.actor.preferred_username}
                          size={56}
                        />
                      </div>
                    </div>
                    <span class="w-16 text-center text-xs leading-tight text-neutral-400 line-clamp-2">
                      {as.actor.name || as.actor.preferred_username}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </Show>
    </Show>
  );
}
