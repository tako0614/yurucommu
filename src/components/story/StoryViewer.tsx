import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js";
import type { ActorStories } from "../../types/index.ts";
import {
  deleteStory,
  markStoryViewed,
  sendUserDMMessage,
} from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDialog } from "../../lib/useDialog.ts";
import { formatRelativeTime } from "../../lib/datetime.ts";
import { ErrorIcon } from "./viewer/StoryViewerIcons.tsx";
import { StoryViewerActionBar } from "./viewer/StoryViewerActionBar.tsx";
import { StoryViewerDeleteDialog } from "./viewer/StoryViewerDeleteDialog.tsx";
import { StoryViewerHeader } from "./viewer/StoryViewerHeader.tsx";
import { renderStoryOverlay } from "./viewer/StoryViewerOverlays.tsx";
import { StoryViewerProgress } from "./viewer/StoryViewerProgress.tsx";
import { StoryInsightsSheet } from "./viewer/StoryInsightsSheet.tsx";
import { useStorySocialActions } from "./viewer/useStorySocialActions.ts";
import { useStoryPlayback } from "./viewer/useStoryPlayback.ts";

interface StoryViewerProps {
  actorStories: ActorStories[];
  initialActorIndex: number;
  initialStoryIndex?: number;
  currentUserApId?: string;
  onClose: () => void;
}

export function StoryViewer(props: StoryViewerProps) {
  const { t, language } = useI18n();
  const [localActorStories, setLocalActorStories] = createSignal(
    props.actorStories,
  );
  const [actorIndex, setActorIndex] = createSignal(props.initialActorIndex);
  const [storyIndex, setStoryIndex] = createSignal(
    props.initialStoryIndex ?? 0,
  );
  const [containerSize, setContainerSize] = createSignal({
    width: 0,
    height: 0,
  });
  const [showDeleteConfirm, setShowDeleteConfirm] = createSignal(false);
  const [showInsights, setShowInsights] = createSignal(false);
  const [isMuted, setIsMuted] = createSignal(true);
  // equals: false so the same message twice in a row (two replies within
  // the 2s window) restarts the timer instead of expiring with the first.
  const [toastMessage, setToastMessage] = createSignal<string | null>(null, {
    equals: false,
  });
  let containerRef!: HTMLDivElement;
  let storyContainerRef!: HTMLDivElement;

  const currentActorStories = createMemo(
    () => localActorStories()[actorIndex()],
  );
  const currentStory = createMemo(
    () => currentActorStories()?.stories[storyIndex()],
  );
  const isOwnStory = createMemo(
    () =>
      props.currentUserApId != null &&
      currentActorStories()?.actor.ap_id === props.currentUserApId,
  );
  const isLiked = createMemo(() => !!currentStory()?.liked);

  // Shared modal-dialog primitive: focus moves into the viewer, Tab is trapped
  // inside it (previously it could reach the feed behind the aria-modal
  // dialog), Escape closes via the shared dialog stack (so the delete-confirm
  // dialog, which registers on top, receives Escape first), and background
  // scroll is ref-count locked — replacing the viewer's ad-hoc overflow toggle.
  useDialog({
    isOpen: () => true,
    onClose: () => {
      // Escape while typing a reply steps back to the story (blur the input),
      // it does NOT close the whole viewer and throw the draft away; a second
      // Escape then closes the viewer.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.tagName === "INPUT" &&
        containerRef?.contains(active)
      ) {
        active.blur();
        return;
      }
      props.onClose();
    },
    container: () => containerRef,
    // Focus the story itself, not its first button: on 閉じる (or on your own
    // story, ストーリーを削除) a Space meant for "next" activated the button.
    // From the story, Space / → go on, ← goes back, Escape closes.
    initialFocus: () => containerRef,
  });

  createEffect(() => {
    setLocalActorStories(props.actorStories);
  });

  createEffect(() => {
    const msg = toastMessage();
    if (!msg) return;
    const timeoutId = window.setTimeout(() => setToastMessage(null), 2000);
    onCleanup(() => window.clearTimeout(timeoutId));
  });

  // Update container size for overlay positioning
  createEffect(() => {
    // Track currentStory to re-run when story changes
    currentStory();
    const updateSize = () => {
      if (storyContainerRef) {
        const rect = storyContainerRef.getBoundingClientRect();
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    window.addEventListener("resize", updateSize);
    onCleanup(() => window.removeEventListener("resize", updateSize));
  });

  // Mark story as viewed when displaying. Track the ap_ids we've already POSTed
  // a view for in a Set: a like / vote / share replaces the current story object
  // (new identity, `viewed` still false locally), which re-emits currentStory()
  // and would otherwise re-fire the view write for an already-viewed story. The
  // server is idempotent, but this avoids the wasted request; a failed write is
  // un-recorded so the next emit can retry.
  const viewedMarked = new Set<string>();
  createEffect(() => {
    const story = currentStory();
    if (story && !story.viewed && !viewedMarked.has(story.ap_id)) {
      viewedMarked.add(story.ap_id);
      markStoryViewed(story.ap_id).catch((e) => {
        viewedMarked.delete(story.ap_id);
        console.error(e);
      });
    }
  });

  const playback = useStoryPlayback({
    actorStories: localActorStories,
    actorIndex,
    setActorIndex,
    storyIndex,
    setStoryIndex,
    currentActorStories,
    currentStory,
    showDeletePrompt: showDeleteConfirm,
    showInsights,
    onStoryReset: () => setShowDeleteConfirm(false),
    onClose: () => props.onClose(),
  });

  const { handleVote, handleLike, handleShare } = useStorySocialActions({
    currentStory,
    currentActorStories,
    setLocalActorStories,
    setToastMessage,
    t,
  });

  // Reply target, captured when the reply input gains focus (and re-captured on
  // every focus). The DM must go to the author whose story the draft was typed
  // for — resolving the author only at submit time could mis-aim the message if
  // the viewer advanced to another actor mid-draft.
  let replyTargetApId: string | null = null;

  // Focusing the reply input pauses playback (like holding the story): without
  // this the auto-advance timer keeps running under the keyboard, the story
  // flips mid-typing, and the draft re-aims at the next actor.
  const handleReplyFocusChange = (focused: boolean) => {
    playback.handleReplyFocusChange(focused);
    if (focused) {
      replyTargetApId = currentActorStories()?.actor.ap_id ?? null;
    }
  };

  // Send a reply to the story author as a direct message (Note). Returns true
  // on success so the action bar can clear its input.
  const handleReply = async (text: string): Promise<boolean> => {
    const authorApId = replyTargetApId ?? currentActorStories()?.actor.ap_id;
    if (!authorApId) return false;
    try {
      await sendUserDMMessage(authorApId, text);
      setToastMessage(t("story.replySent"));
      return true;
    } catch (err) {
      console.error("Failed to send story reply:", err);
      setToastMessage(t("story.replyFailed"));
      return false;
    }
  };

  // Handle delete story. The prompt pauses playback: otherwise the story ran
  // out behind it, the viewer moved on and the prompt vanished unanswered.
  const handleDeleteStory = () => {
    playback.setPaused(true);
    setShowDeleteConfirm(true);
  };
  const cancelDelete = () => {
    setShowDeleteConfirm(false);
    playback.setPaused(false);
  };

  // Confirm delete story
  const confirmDelete = async () => {
    const story = currentStory();
    if (!story) return;

    try {
      await deleteStory(story.ap_id);
      // Prune the deleted story from local state — otherwise it lingers in the
      // array: the progress-bar count is wrong, goPrev returns into the gone
      // story (404 on view/like), and emptying an actor's group can collapse the
      // viewer to a blank screen.
      const ai = actorIndex();
      const si = storyIndex();
      const groupSurvives = localActorStories()[ai].stories.length > 1;
      const groups = localActorStories()
        .map((g, i) =>
          i === ai
            ? { ...g, stories: g.stories.filter((_, j) => j !== si) }
            : g,
        )
        .filter((g) => g.stories.length > 0);

      if (groups.length === 0) {
        props.onClose();
        return;
      }
      batch(() => {
        setLocalActorStories(groups);
        if (groupSurvives) {
          // Same actor: the next story slid into this index (clamp to new last).
          setStoryIndex(Math.min(si, groups[ai].stories.length - 1));
        } else {
          // The actor's group was removed; move to the next available actor.
          setActorIndex(Math.min(ai, groups.length - 1));
          setStoryIndex(0);
        }
      });
    } catch (e) {
      console.error("Failed to delete story:", e);
      setToastMessage(t("common.error"));
    } finally {
      setShowDeleteConfirm(false);
      playback.setPaused(false);
    }
  };

  return (
    <Show when={currentActorStories() && currentStory()}>
      <div
        class="fixed inset-0 z-51 flex items-center justify-center bg-black"
        role="dialog"
        aria-modal="true"
        aria-label={t("story.viewerAriaLabel")}
      >
        {/* Stage = the 9:16 story card. All chrome (progress, header, action
            bar, insights) lives INSIDE this so on desktop it aligns to the card
            instead of spanning the whole window. Tap zones (containerRef) and
            overlay coords (storyContainerRef) are both measured from it. */}
        <div
          ref={containerRef}
          tabindex="-1"
          // Focus starts on the story itself; Shift+Tab from there wraps to
          // the last control instead of leaving for the page behind.
          onKeyDown={(e) => {
            if (e.key !== "Tab" || !e.shiftKey || e.target !== containerRef)
              return;
            const controls = Array.from(
              containerRef.querySelectorAll<HTMLElement>(
                "a[href], button:not([disabled]), input:not([disabled])",
              ),
            ).filter((el) => el.getClientRects().length > 0);
            const last = controls[controls.length - 1];
            if (last) {
              e.preventDefault();
              last.focus();
            }
          }}
          class="relative w-full h-full cursor-pointer select-none overflow-hidden bg-neutral-900 [-webkit-touch-callout:none] sm:h-[calc(100vh-2rem)] sm:aspect-[9/16] sm:w-auto sm:max-h-[900px] sm:rounded-xl [&_a]:[-webkit-touch-callout:default] [&_input]:[-webkit-touch-callout:default] [&_textarea]:[-webkit-touch-callout:default]"
          onClick={(event) => playback.handleStageClick(event, containerRef)}
          onPointerDown={playback.handlePressStart}
          // A long press is a hold, not the phone's image/text menu (which
          // would also cancel the press mid-hold). The reply field and
          // overlay links keep their own menu (paste, open link): here, and
          // in the class, since -webkit-touch-callout is inherited.
          onContextMenu={(e) => {
            if (!(e.target as HTMLElement).closest("input,textarea,a")) {
              e.preventDefault();
            }
          }}
        >
          <StoryViewerProgress
            totalStories={currentActorStories()!.stories.length}
            storyIndex={storyIndex()}
            progress={playback.progress()}
          />

          <StoryViewerHeader
            actor={currentActorStories()!.actor}
            timeLabel={formatRelativeTime(currentStory()!.published, {
              maxDays: 1,
              locale: language(),
            })}
            isVideo={playback.isVideo()}
            isMuted={isMuted()}
            isOwnStory={Boolean(isOwnStory())}
            onToggleMute={() => setIsMuted(!isMuted())}
            onDelete={handleDeleteStory}
            onClose={props.onClose}
          />

          {/* Media / caption / overlays — measured box for overlay coords. */}
          {/* touch-none: the browser never takes a press on the media for a
              pan or zoom, which would cancel a hold. Kept off the stage so
              the insights list (a sibling) still scrolls. */}
          <div ref={storyContainerRef} class="absolute inset-0 touch-none">
            {/* Media content - directly from story.attachment */}
            <Show
              when={
                !playback.mediaError() &&
                currentStory()!.attachment.mediaType.startsWith("image/")
              }
            >
              <img
                src={
                  currentStory()!.attachment.url ||
                  `/media/${currentStory()!.attachment.r2_key.replace(
                    /^uploads\//,
                    "",
                  )}`
                }
                alt=""
                // Presses go to the stage: a long press on the image itself
                // opened the phone's save/share menu instead of pausing.
                class="pointer-events-none w-full h-full object-cover"
                draggable={false}
                onError={playback.handleMediaError}
              />
            </Show>
            <Show
              when={
                !playback.mediaError() &&
                currentStory()!.attachment.mediaType.startsWith("video/")
              }
            >
              <video
                ref={playback.setVideoElement}
                src={
                  currentStory()!.attachment.url ||
                  `/media/${currentStory()!.attachment.r2_key.replace(
                    /^uploads\//,
                    "",
                  )}`
                }
                class="pointer-events-none w-full h-full object-cover"
                muted={isMuted()}
                playsinline
                onEnded={playback.handleVideoEnded}
                onTimeUpdate={playback.handleVideoTimeUpdate}
                onLoadedMetadata={playback.handleVideoLoadedMetadata}
                onCanPlay={playback.handleVideoCanPlay}
                onError={playback.handleMediaError}
              />
            </Show>

            {/* Media error fallback */}
            <Show when={playback.mediaError()}>
              <div class="absolute inset-0 flex items-center justify-center bg-neutral-900">
                <div class="text-center text-neutral-400">
                  <ErrorIcon />
                  <p class="mt-2">{t("story.mediaLoadFailed")}</p>
                </div>
              </div>
            </Show>

            {/* Caption (user-authored text shown over the story). Sits above
                the bottom controls (reply field / insights button), which
                take the lowest ~70px of the card, and stops short of the
                header: a near-maximum caption on a short card is cut at the
                end instead of running under either. */}
            <Show when={currentStory()!.caption}>
              <div class="absolute bottom-20 left-0 right-0 max-h-[calc(100%-10rem)] overflow-hidden px-4 pointer-events-none">
                <p class="text-white text-sm leading-snug whitespace-pre-wrap drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]">
                  {currentStory()!.caption}
                </p>
              </div>
            </Show>

            {/* Overlays rendering */}
            <Show when={currentStory()!.overlays && containerSize().width > 0}>
              <div class="absolute inset-0 pointer-events-none">
                <div class="pointer-events-auto">
                  <For each={currentStory()!.overlays}>
                    {(overlay) => (
                      <div>
                        {renderStoryOverlay(
                          t,
                          overlay,
                          containerSize(),
                          currentStory()!.ap_id,
                          currentStory()!.votes,
                          currentStory()!.votes_total,
                          currentStory()!.user_vote,
                          handleVote,
                          isOwnStory(),
                        )}
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          <Show when={toastMessage()}>
            <div
              role="status"
              aria-live="polite"
              class="absolute bottom-24 left-1/2 z-30 max-w-[calc(100%-2rem)] -translate-x-1/2 truncate rounded-full bg-black/80 px-4 py-2 text-sm text-white shadow-lg"
            >
              {toastMessage()}
            </div>
          </Show>

          {/* Own-story insights entry (author-only "seen by"). Opening it pauses
            playback so the sheet isn't dismissed by auto-advance. */}
          <Show when={isOwnStory()}>
            <button
              type="button"
              class="absolute bottom-5 left-4 z-30 flex min-h-11 md:min-h-0 items-center gap-2 rounded-full bg-black/50 px-4 py-2.5 md:py-2 text-sm text-white backdrop-blur-sm"
              onClick={(e) => {
                e.stopPropagation();
                playback.setPaused(true);
                setShowInsights(true);
              }}
            >
              <svg
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              {t("story.insights.title")}
            </button>
          </Show>

          <StoryViewerActionBar
            isLiked={isLiked()}
            placeholder={t("story.replyPlaceholder")}
            sendLabel={t("dm.send")}
            onReply={isOwnStory() ? undefined : handleReply}
            onReplyFocusChange={handleReplyFocusChange}
            onLike={handleLike}
            onShare={handleShare}
          />

          <StoryInsightsSheet
            open={showInsights()}
            story={currentStory()!}
            locale={language()}
            onClose={() => {
              setShowInsights(false);
              playback.setPaused(false);
            }}
          />
        </div>

        <StoryViewerDeleteDialog
          open={showDeleteConfirm()}
          returnFocus={() => containerRef}
          onCancel={cancelDelete}
          onConfirm={confirmDelete}
        />
      </div>
    </Show>
  );
}

export default StoryViewer;
