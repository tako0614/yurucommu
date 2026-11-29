import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { ActorStories } from "../../../types/index.ts";

type LikeResult = { liked: boolean; like_count: number };
type VoteResult = { votes: number[]; total: number; user_vote: number };
type ShareResult = { share_count: number };

const likeStory = mock(async (_id: string): Promise<LikeResult> => ({
  liked: true,
  like_count: 5,
}));
const unlikeStory = mock(async (_id: string): Promise<LikeResult> => ({
  liked: false,
  like_count: 4,
}));
const voteOnStory = mock(
  async (_id: string, _option: number): Promise<VoteResult> => ({
    votes: [1, 2],
    total: 3,
    user_vote: 1,
  }),
);
const shareStory = mock(async (_id: string): Promise<ShareResult> => ({
  share_count: 8,
}));

mock.module("../../../lib/api.ts", () => ({
  likeStory,
  unlikeStory,
  voteOnStory,
  shareStory,
}));

const { useStorySocialActions } = await import("./useStorySocialActions.ts");

const originalNavigator = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
afterEach(() => {
  if (originalNavigator) {
    Object.defineProperty(globalThis, "navigator", originalNavigator);
  } else {
    Reflect.deleteProperty(globalThis, "navigator");
  }
  likeStory.mockClear();
  likeStory.mockImplementation(async () => ({ liked: true, like_count: 5 }));
  unlikeStory.mockClear();
  unlikeStory.mockImplementation(async () => ({ liked: false, like_count: 4 }));
  voteOnStory.mockClear();
  voteOnStory.mockImplementation(async () => ({
    votes: [1, 2],
    total: 3,
    user_vote: 1,
  }));
  shareStory.mockClear();
  shareStory.mockImplementation(async () => ({ share_count: 8 }));
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function storyGroups(): ActorStories[] {
  return [
    {
      actor: { ap_id: "actor-a", name: "Alice" },
      stories: [
        { ap_id: "story-a", liked: false, like_count: 4, share_count: 7 },
      ],
    },
    {
      actor: { ap_id: "actor-b", name: "Bob" },
      stories: [
        { ap_id: "story-b", liked: false, like_count: 1, share_count: 2 },
      ],
    },
  ] as ActorStories[];
}

function harness() {
  return createRoot((dispose) => {
    const [groups, setGroups] = createSignal(storyGroups());
    const [index, setIndex] = createSignal(0);
    const [toast, setToast] = createSignal<string | null>(null, {
      equals: false,
    });
    // The server build of Solid used by Bun does not update createMemo;
    // these accessors retain the client viewer's read semantics in this fixture.
    const currentActorStories = () => groups()[index()];
    const currentStory = () => currentActorStories()?.stories[0];
    const actions = useStorySocialActions({
      currentStory,
      currentActorStories,
      setLocalActorStories: setGroups,
      setToastMessage: setToast,
      t: (key) => key,
    });
    return { dispose, groups, index, setIndex, toast, currentStory, actions };
  });
}

function setNavigator(value: object) {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });
}

test("like locks duplicate taps and settles against the captured AP ID after navigation", async () => {
  const pending = deferred<LikeResult>();
  likeStory.mockImplementation(async () => pending.promise);
  const h = harness();
  const first = h.actions.handleLike();
  const duplicate = h.actions.handleLike();
  h.setIndex(1);
  expect(likeStory).toHaveBeenCalledTimes(1);
  expect(likeStory).toHaveBeenCalledWith("story-a");
  pending.resolve({ liked: true, like_count: 5 });
  await Promise.all([first, duplicate]);
  expect(h.groups()[0].stories[0].liked).toBe(true);
  expect(h.groups()[1].stories[0].liked).toBe(false);
  h.dispose();
});

test("like lock belongs to each viewer and retry uses the current liked value", async () => {
  const pending = deferred<LikeResult>();
  likeStory.mockImplementationOnce(async () => pending.promise);
  const a = harness();
  const b = harness();
  const first = a.actions.handleLike();
  await b.actions.handleLike();
  expect(likeStory).toHaveBeenCalledTimes(2);
  pending.resolve({ liked: true, like_count: 5 });
  await first;
  await a.actions.handleLike();
  expect(unlikeStory).toHaveBeenCalledWith("story-a");
  a.dispose();
  b.dispose();
});

test("vote uses its explicit target and preserves the other actor", async () => {
  const pending = deferred<VoteResult>();
  voteOnStory.mockImplementation(async () => pending.promise);
  const h = harness();
  const request = h.actions.handleVote("story-a", 1);
  h.setIndex(1);
  pending.resolve({ votes: [1, 2], total: 3, user_vote: 1 });
  await request;
  expect(voteOnStory).toHaveBeenCalledWith("story-a", 1);
  expect(h.groups()[0].stories[0].user_vote).toBe(1);
  expect(h.groups()[1].stories[0].user_vote).toBeUndefined();
  h.dispose();
});

test("like and vote failures show the existing error and release the like lock", async () => {
  likeStory.mockImplementationOnce(async () => {
    throw new Error("like failed");
  });
  voteOnStory.mockImplementationOnce(async () => {
    throw new Error("vote failed");
  });
  const h = harness();
  const originalError = console.error;
  console.error = () => {};
  try {
    await h.actions.handleLike();
    expect(h.toast()).toBe("common.error");
    await h.actions.handleVote("story-a", 0);
    expect(h.toast()).toBe("common.error");
    await h.actions.handleLike();
  } finally {
    console.error = originalError;
  }
  expect(likeStory).toHaveBeenCalledTimes(2);
  expect(h.groups()[0].stories[0].liked).toBe(true);
  h.dispose();
});

test("social result changes do not change the story identity used by playback", async () => {
  const h = harness();
  const before = h.currentStory();
  await h.actions.handleLike();
  expect(h.currentStory()).not.toBe(before);
  expect(h.currentStory()?.ap_id).toBe("story-a");
  h.dispose();
});

test("native share records the captured story after navigation", async () => {
  const pending = deferred<void>();
  const nativeShare = mock(async (_data: ShareData) => pending.promise);
  setNavigator({ share: nativeShare });
  const h = harness();
  const request = h.actions.handleShare();
  h.setIndex(1);
  expect(nativeShare).toHaveBeenCalledWith({ title: "Alice", url: "story-a" });
  pending.resolve();
  await request;
  expect(shareStory).toHaveBeenCalledWith("story-a");
  expect(h.groups()[0].stories[0].share_count).toBe(8);
  expect(h.groups()[1].stories[0].share_count).toBe(2);
  h.dispose();
});

test("clipboard fallback copies the AP ID and reports record failure", async () => {
  const writeText = mock(async (_text: string) => {});
  setNavigator({ clipboard: { writeText } });
  shareStory.mockImplementation(async () => {
    throw new Error("record failed");
  });
  const h = harness();
  const originalError = console.error;
  console.error = () => {};
  try {
    await h.actions.handleShare();
  } finally {
    console.error = originalError;
  }
  expect(writeText).toHaveBeenCalledWith("story-a");
  expect(h.toast()).toBe("story.shareRecordFailed");
  h.dispose();
});

test("missing share APIs, native cancellation, and rejected share retain their messages", async () => {
  const h = harness();
  setNavigator({});
  await h.actions.handleShare();
  expect(h.toast()).toBe("story.shareUnavailable");
  expect(shareStory).not.toHaveBeenCalled();
  setNavigator({
    share: async () => {
      throw new DOMException("cancel", "AbortError");
    },
  });
  await h.actions.handleShare();
  expect(h.toast()).toBe("story.shareUnavailable");
  const originalError = console.error;
  console.error = () => {};
  setNavigator({
    clipboard: {
      writeText: async () => {
        throw new Error("clipboard");
      },
    },
  });
  try {
    await h.actions.handleShare();
  } finally {
    console.error = originalError;
  }
  expect(h.toast()).toBe("story.shareFailed");
  h.dispose();
});
