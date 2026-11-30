import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  type Accessor,
  type Setter,
} from "solid-js";
import type { ActorStories } from "../../../types/index.ts";
import {
  parseStoryDuration,
  previousStoryPosition,
} from "./storyViewerUtils.ts";

type Story = ActorStories["stories"][number];
type PlaybackClock = {
  now: () => number;
  setTimeout: (
    callback: () => void,
    ms: number,
  ) => ReturnType<typeof setTimeout>;
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
  setInterval: (
    callback: () => void,
    ms: number,
  ) => ReturnType<typeof setInterval>;
  clearInterval: (timer: ReturnType<typeof setInterval>) => void;
};

interface StoryPlaybackOptions {
  actorStories: Accessor<ActorStories[]>;
  actorIndex: Accessor<number>;
  setActorIndex: Setter<number>;
  storyIndex: Accessor<number>;
  setStoryIndex: Setter<number>;
  currentActorStories: Accessor<ActorStories | undefined>;
  currentStory: Accessor<Story | undefined>;
  showDeletePrompt: Accessor<boolean>;
  showInsights: Accessor<boolean>;
  onStoryReset: () => void;
  onClose: () => void;
  clock?: PlaybackClock;
}

const VIDEO_STALL_TIMEOUT_MS = 8000;
const TICK_MS = 50;
const HOLD_MS = 300;

const systemClock: PlaybackClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer),
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (timer) => globalThis.clearInterval(timer),
};

/** Owns StoryViewer progress, pause state, media events, and story advancement. */
export function useStoryPlayback(options: StoryPlaybackOptions) {
  const clock = options.clock ?? systemClock;
  const [progress, setProgress] = createSignal(0);
  const [isPaused, setPaused] = createSignal(false);
  const [videoActivityTick, setVideoActivityTick] = createSignal(0);
  const [mediaError, setMediaError] = createSignal(false);
  const isVideo = createMemo(
    () =>
      options.currentStory()?.attachment?.mediaType?.startsWith("video/") ??
      false,
  );
  let videoRef: HTMLVideoElement | undefined;
  let isPausedRef = false;
  let timerRef: ReturnType<typeof setTimeout> | null = null;
  let progressTimerRef: ReturnType<typeof setInterval> | null = null;
  let holdActive = false;
  let replyFocused = false;
  const handleReplyFocusChange = (focused: boolean) => {
    replyFocused = focused;
    setPaused(focused || holdActive);
  };

  const goNext = () => {
    const cas = options.currentActorStories();
    if (!cas?.stories) return;
    if (options.storyIndex() < cas.stories.length - 1) {
      options.setStoryIndex(options.storyIndex() + 1);
      return;
    }
    if (options.actorIndex() < options.actorStories().length - 1) {
      batch(() => {
        options.setActorIndex(options.actorIndex() + 1);
        options.setStoryIndex(0);
      });
      return;
    }
    options.onClose();
  };

  const goPrev = () => {
    const previous = previousStoryPosition(
      options.actorStories().map((actor) => actor.stories?.length ?? 0),
      options.actorIndex(),
      options.storyIndex(),
    );
    if (!previous) {
      setProgress(0);
      if (isVideo() && videoRef) videoRef.currentTime = 0;
      else startTimer();
      return;
    }
    batch(() => {
      options.setActorIndex(previous.actorIndex);
      options.setStoryIndex(previous.storyIndex);
    });
  };

  const startTimer = () => {
    const story = options.currentStory();
    if (!story || isVideo()) return;
    const duration = parseStoryDuration(story.displayDuration);
    if (timerRef) clock.clearTimeout(timerRef);
    if (progressTimerRef) clock.clearInterval(progressTimerRef);
    let elapsed = 0;
    progressTimerRef = clock.setInterval(() => {
      if (isPausedRef) return;
      elapsed += TICK_MS;
      setProgress(Math.min((elapsed / duration) * 100, 100));
      if (elapsed >= duration) {
        if (progressTimerRef) clock.clearInterval(progressTimerRef);
        goNext();
      }
    }, TICK_MS);
  };

  // Keep media state and the delete prompt aligned with the active story before
  // installing the timer and stall-watchdog effects below.
  createEffect(() => {
    options.actorIndex();
    options.storyIndex();
    setMediaError(false);
    setVideoActivityTick(0);
    options.onStoryReset();
  });

  createEffect(() => {
    const paused = isPaused();
    isPausedRef = paused;
    if (isVideo() && videoRef) {
      if (paused) videoRef.pause();
      else videoRef.play().catch(() => setMediaError(true));
    }
  });

  // Re-arm only when the active story AP ID changes. Social updates replace the
  // Story object while retaining that ID and must not restart image progress.
  const currentStoryId = createMemo(() => options.currentStory()?.ap_id);
  createEffect(
    on(currentStoryId, () => {
      if (!isVideo()) {
        setProgress(0);
        startTimer();
      }
      onCleanup(() => {
        if (timerRef) clock.clearTimeout(timerRef);
        if (progressTimerRef) clock.clearInterval(progressTimerRef);
      });
    }),
  );

  // A stalled video advances after the same watchdog interval; actual playback
  // events re-arm it and pause causes suspend it.
  createEffect(() => {
    options.actorIndex();
    options.storyIndex();
    const video = isVideo();
    const errored = mediaError();
    videoActivityTick();
    if (!video) return;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    if (errored) {
      if (!options.showDeletePrompt())
        stallTimer = clock.setTimeout(goNext, 1500);
    } else if (!isPaused()) {
      stallTimer = clock.setTimeout(goNext, VIDEO_STALL_TIMEOUT_MS);
    }
    onCleanup(() => {
      if (stallTimer) clock.clearTimeout(stallTimer);
    });
  });

  const handleVideoEnded = () => goNext();
  const handleVideoTimeUpdate = (event: Event) => {
    const video = event.currentTarget as HTMLVideoElement;
    if (video.duration) setProgress((video.currentTime / video.duration) * 100);
    setVideoActivityTick((tick) => tick + 1);
  };
  const handleVideoLoadedMetadata = () => {
    setProgress(0);
    setVideoActivityTick((tick) => tick + 1);
    if (videoRef && !isPaused()) {
      videoRef.play().catch(() => setMediaError(true));
    }
  };
  const handleVideoCanPlay = () => {
    setVideoActivityTick((tick) => tick + 1);
    if (videoRef && !isPaused() && videoRef.paused) {
      videoRef.play().catch(() => setMediaError(true));
    }
  };

  createEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (options.showDeletePrompt() || options.showInsights()) return;
      const active = document.activeElement;
      const activeTag = active instanceof HTMLElement ? active.tagName : "";
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      if (event.key === "ArrowLeft") {
        goPrev();
      } else if (event.key === "ArrowRight" || event.key === " ") {
        if (event.key === " ") {
          if (activeTag === "BUTTON") return;
          event.preventDefault();
        }
        goNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    onCleanup(() => window.removeEventListener("keydown", handleKeyDown));
  });

  let pressStartedAt = 0;
  let pressWasHold = false;
  const handlePressStart = () => {
    holdActive = true;
    pressWasHold = false;
    pressStartedAt = clock.now();
    setPaused(true);
  };
  const handlePressEnd = () => {
    if (!holdActive) return;
    holdActive = false;
    pressWasHold = clock.now() - pressStartedAt >= HOLD_MS;
    if (
      !replyFocused &&
      !options.showInsights() &&
      !options.showDeletePrompt()
    ) {
      setPaused(false);
    }
  };
  window.addEventListener("pointerup", handlePressEnd);
  window.addEventListener("pointercancel", handlePressEnd);
  onCleanup(() => {
    window.removeEventListener("pointerup", handlePressEnd);
    window.removeEventListener("pointercancel", handlePressEnd);
  });

  const handleStageClick = (event: MouseEvent, container: HTMLElement) => {
    if (pressWasHold) {
      pressWasHold = false;
      return;
    }
    if ((event.target as HTMLElement).closest("button,a,input")) return;
    const rect = container.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < rect.width / 3) goPrev();
    else goNext();
  };

  return {
    progress,
    isPaused,
    setPaused,
    handleReplyFocusChange,
    isVideo,
    mediaError,
    setVideoElement: (element: HTMLVideoElement) => {
      videoRef = element;
    },
    goNext,
    goPrev,
    handlePressStart,
    handleStageClick,
    handleVideoEnded,
    handleVideoTimeUpdate,
    handleVideoLoadedMetadata,
    handleVideoCanPlay,
    handleMediaError: () => setMediaError(true),
  };
}
