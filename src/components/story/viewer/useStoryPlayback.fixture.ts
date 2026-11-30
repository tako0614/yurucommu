import { expect, test } from "bun:test";
import { createMemo, createRoot, createSignal } from "solid-js";
import type { ActorStories } from "../../../types/index.ts";
import { useStoryPlayback } from "./useStoryPlayback.ts";

class FakeClock {
  currentTime = 0;
  nextId = 0;
  timers = new Map<
    number,
    { at: number; interval: number | null; callback: () => void }
  >();

  now = () => this.currentTime;
  setTimeout = (callback: () => void, delay: number) =>
    this.add(callback, delay, null);
  clearTimeout = (id: number) => this.timers.delete(id);
  setInterval = (callback: () => void, delay: number) =>
    this.add(callback, delay, delay);
  clearInterval = (id: number) => this.timers.delete(id);

  add(callback: () => void, delay: number, interval: number | null) {
    const id = ++this.nextId;
    this.timers.set(id, { at: this.currentTime + delay, interval, callback });
    return id;
  }

  advance(ms: number) {
    const target = this.currentTime + ms;
    while (true) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      this.currentTime = timer.at;
      if (timer.interval === null) this.timers.delete(id);
      else timer.at += timer.interval;
      timer.callback();
    }
    this.currentTime = target;
  }
}

const listeners = new EventTarget();
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: listeners,
});
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: { activeElement: null },
});

function story(id: string, mediaType = "image/png", duration = "PT1S") {
  return {
    ap_id: id,
    displayDuration: duration,
    attachment: { mediaType },
  };
}

function groups() {
  return [
    {
      actor: { ap_id: "actor-a" },
      stories: [story("story-a"), story("story-a2")],
    },
    { actor: { ap_id: "actor-b" }, stories: [story("story-b")] },
  ] as ActorStories[];
}

function harness(initial = groups()) {
  const clock = new FakeClock();
  let dispose!: () => void;
  const view = createRoot((release) => {
    dispose = release;
    const [actorStories, setActorStories] = createSignal(initial);
    const [actorIndex, setActorIndex] = createSignal(0);
    const [storyIndex, setStoryIndex] = createSignal(0);
    const [showDeletePrompt, setShowDeletePrompt] = createSignal(false);
    const [showInsights, setShowInsights] = createSignal(false);
    let closeCalls = 0;
    const currentActorStories = createMemo(() => actorStories()[actorIndex()]);
    const currentStory = createMemo(
      () => currentActorStories()?.stories[storyIndex()],
    );
    const playback = useStoryPlayback({
      actorStories,
      actorIndex,
      setActorIndex,
      storyIndex,
      setStoryIndex,
      currentActorStories,
      currentStory,
      showDeletePrompt,
      showInsights,
      onStoryReset: () => setShowDeletePrompt(false),
      onClose: () => closeCalls++,
      clock: clock as never,
    });
    return {
      actorStories,
      setActorStories,
      actorIndex,
      storyIndex,
      setShowDeletePrompt,
      setShowInsights,
      currentStory,
      playback,
      get closeCalls() {
        return closeCalls;
      },
    };
  });
  return { view, clock, dispose };
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

test("image hold pauses elapsed progress and swallows its release click", async () => {
  const h = harness();
  try {
    await flush();
    h.clock.advance(250);
    expect(h.view.playback.progress()).toBe(25);
    h.view.playback.handlePressStart();
    h.clock.advance(1000);
    expect(h.view.playback.progress()).toBe(25);
    expect(h.view.playback.isPaused()).toBe(true);

    listeners.dispatchEvent(new Event("pointerup"));
    expect(h.view.playback.isPaused()).toBe(false);
    h.view.playback.handleStageClick(
      {
        target: { closest: () => null },
        clientX: 90,
      } as unknown as MouseEvent,
      { getBoundingClientRect: () => ({ left: 0, width: 300 }) } as HTMLElement,
    );
    expect(h.view.storyIndex()).toBe(0);
    h.clock.advance(750);
    await flush();
    expect(h.view.storyIndex()).toBe(1);
    expect(h.view.playback.progress()).toBe(0);
  } finally {
    h.dispose();
  }
});

test("same story identity retains image progress across social object updates", async () => {
  const h = harness();
  try {
    await flush();
    h.clock.advance(200);
    expect(h.view.playback.progress()).toBe(20);
    h.view.setActorStories((previous) =>
      previous.map((group, index) =>
        index === 0
          ? {
              ...group,
              stories: group.stories.map((item, storyIndex) =>
                storyIndex === 0 ? { ...item, liked: true } : item,
              ),
            }
          : group,
      ),
    );
    await flush();
    h.clock.advance(50);
    expect(h.view.playback.progress()).toBe(25);
    expect(h.view.currentStory()?.ap_id).toBe("story-a");
  } finally {
    h.dispose();
  }
});

test("reply pause remains active when a stage hold ends", async () => {
  const h = harness();
  try {
    await flush();
    h.view.playback.handleReplyFocusChange(true);
    h.view.playback.handlePressStart();
    h.clock.advance(400);
    listeners.dispatchEvent(new Event("pointerup"));
    expect(h.view.playback.isPaused()).toBe(true);
    h.view.playback.handleReplyFocusChange(false);
    expect(h.view.playback.isPaused()).toBe(false);
  } finally {
    h.dispose();
  }
});

test("video progress re-arms stall watchdog and advances only after a full stall", async () => {
  const h = harness([
    {
      actor: { ap_id: "actor-a" },
      stories: [story("video-a", "video/mp4"), story("video-b", "video/mp4")],
    },
  ] as ActorStories[]);
  const video = {
    duration: 10,
    currentTime: 3,
    paused: true,
    play: async () => {},
    pause: () => {},
  } as unknown as HTMLVideoElement;
  try {
    await flush();
    h.view.playback.setVideoElement(video);
    h.view.playback.handleVideoLoadedMetadata();
    expect(h.view.playback.progress()).toBe(0);
    h.view.playback.handleVideoTimeUpdate({
      currentTarget: video,
    } as unknown as Event);
    expect(h.view.playback.progress()).toBe(30);
    await flush();

    h.clock.advance(7000);
    expect(h.view.storyIndex()).toBe(0);
    h.view.playback.handleVideoTimeUpdate({
      currentTarget: video,
    } as unknown as Event);
    await flush();
    h.clock.advance(7999);
    expect(h.view.storyIndex()).toBe(0);
    h.clock.advance(1);
    await flush();
    expect(h.view.storyIndex()).toBe(1);
  } finally {
    h.dispose();
  }
});

test("next and previous navigation keep actor/story indexes in valid pairs", async () => {
  const h = harness();
  try {
    await flush();
    h.view.playback.goNext();
    expect([h.view.actorIndex(), h.view.storyIndex()]).toEqual([0, 1]);
    h.view.playback.goNext();
    await flush();
    expect([h.view.actorIndex(), h.view.storyIndex()]).toEqual([1, 0]);
    h.view.playback.goPrev();
    await flush();
    expect([h.view.actorIndex(), h.view.storyIndex()]).toEqual([0, 1]);
    h.view.playback.goPrev();
    await flush();
    expect([h.view.actorIndex(), h.view.storyIndex()]).toEqual([0, 0]);
    h.view.playback.goNext();
    await flush();
    h.view.playback.goNext();
    h.view.playback.goNext();
    expect(h.view.closeCalls).toBe(1);
  } finally {
    h.dispose();
  }
});

test("media error waits behind the delete prompt, then advances after the fallback", async () => {
  const h = harness([
    {
      actor: { ap_id: "actor-a" },
      stories: [
        story("video-error", "video/mp4"),
        story("after-error", "video/mp4"),
      ],
    },
  ] as ActorStories[]);
  try {
    await flush();
    h.view.setShowDeletePrompt(true);
    h.view.playback.handleMediaError();
    await flush();
    expect(h.view.playback.mediaError()).toBe(true);
    h.clock.advance(1500);
    expect(h.view.storyIndex()).toBe(0);

    h.view.setShowDeletePrompt(false);
    await flush();
    h.clock.advance(1499);
    expect(h.view.storyIndex()).toBe(0);
    h.clock.advance(1);
    await flush();
    expect(h.view.storyIndex()).toBe(1);
  } finally {
    h.dispose();
  }
});

test("legacy pause boolean preserves overlapping reply, hold, delete, and insights transitions", async () => {
  const h = harness();
  try {
    await flush();
    h.view.playback.handlePressStart();
    h.view.playback.handleReplyFocusChange(true);
    h.view.playback.handleReplyFocusChange(false);
    expect(h.view.playback.isPaused()).toBe(true);
    listeners.dispatchEvent(new Event("pointerup"));
    expect(h.view.playback.isPaused()).toBe(false);

    h.view.playback.handlePressStart();
    h.view.playback.setPaused(true); // delete prompt opens during the hold
    h.view.playback.setPaused(false); // cancel/finally clears the old boolean
    expect(h.view.playback.isPaused()).toBe(false);
    listeners.dispatchEvent(new Event("pointerup"));
    expect(h.view.playback.isPaused()).toBe(false);

    h.view.playback.handlePressStart();
    h.view.playback.setPaused(true); // insights opens during the hold
    h.view.playback.setPaused(false); // insights close clears the old boolean
    expect(h.view.playback.isPaused()).toBe(false);
    listeners.dispatchEvent(new Event("pointerup"));
    expect(h.view.playback.isPaused()).toBe(false);
  } finally {
    h.dispose();
  }
});
