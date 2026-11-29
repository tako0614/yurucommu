import { expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
import type { Post } from "../types/index.ts";
import {
  createPostDetailInteractions,
  type InteractionSettlement,
} from "./post-detail-interactions.ts";

test("a pending interaction follows its provider and actor scope across views", () => {
  const store = createStore();
  let actor = "alice";
  const scope = () => [actor, "instance", "user"] as const;
  const oldView = createPostDetailInteractions(store, scope);
  const newView = createPostDetailInteractions(store, scope);
  const otherStore = createPostDetailInteractions(createStore(), scope);
  const first = oldView.begin("like", "post");
  if (!first) throw new Error("first action must acquire the lock");

  expect(store.get(newView.pending)("like", "post")).toBe(true);
  expect(newView.begin("like", "post")).toBeNull();
  expect(otherStore.isPending("like", "post")).toBe(false);
  expect(newView.isPending("repost", "post")).toBe(false);
  actor = "bob";
  expect(newView.isPending("like", "post")).toBe(false);
  actor = "alice";
  oldView.finish(first);
  const next = newView.begin("like", "post");
  if (!next) throw new Error("the released lock must be reusable");
  oldView.finish(first);
  expect(newView.isPending("like", "post")).toBe(true);
  newView.finish(next);
  expect(store.get(newView.pending)("like", "post")).toBe(false);
});

const scope = () => ["alice", null, null] as const;

function confirmed(id: string): InteractionSettlement {
  return { kind: "like", targetId: id, parentId: id, sameScope: () => true };
}

function mountRefreshView(
  interactions: ReturnType<typeof createPostDetailInteractions>,
) {
  let mounted = true;
  let generation = 0;
  const disposed = Promise.withResolvers<void>();
  const seen: InteractionSettlement[] = [];
  const applied: string[] = [];
  const reads: Array<{ id: string; resolve: (value: Post) => void }> = [];
  const stop = interactions.observe({
    isMounted: () => mounted,
    disposed: disposed.promise,
    findTarget: (settlement) => {
      seen.push(settlement);
      const capturedGeneration = generation;
      return {
        isCurrent: () => generation === capturedGeneration,
        apply: (fresh) => applied.push(fresh.ap_id),
      };
    },
    loadPost: (id) => {
      const response = Promise.withResolvers<Post>();
      reads.push({ id, resolve: response.resolve });
      return response.promise;
    },
    reportRefreshFailure: () => {
      throw new Error("unexpected read failure");
    },
  });
  return {
    seen,
    applied,
    reads,
    advance() {
      generation += 1;
    },
    unmount() {
      mounted = false;
      disposed.resolve();
      stop();
    },
  };
}

// The refresh controller reads the identity, then passes the response to the
// view without interpreting any of the post's remaining fields.
function readResult(id: string): Post {
  return { ap_id: id } as Post;
}

test("a newer refresh or local write supersedes only the matching view's read", async () => {
  const store = createStore();
  const view = createPostDetailInteractions(store, scope);
  const current = mountRefreshView(view);
  const other = mountRefreshView(createPostDetailInteractions(store, scope));
  const first = view.notify(confirmed("post"));
  const second = view.notify(confirmed("post"));
  const unrelated = view.notify(confirmed("other-post"));
  await Promise.resolve();
  expect(current.reads.map(({ id }) => id)).toEqual([
    "post",
    "post",
    "other-post",
  ]);

  expect(view.begin("like", "post")).not.toBeNull();
  for (const read of [...current.reads, ...other.reads]) {
    read.resolve(readResult(read.id));
  }
  await Promise.all([first, second, unrelated]);
  expect(current.applied).toEqual(["other-post"]);
  expect(other.applied).toEqual(["post", "other-post"]);
});

test("settlement reaches only the mounted provider view and waits for its refresh", async () => {
  const store = createStore();
  const original = createPostDetailInteractions(store, scope);
  const unmounted = mountRefreshView(original);
  unmounted.unmount();
  const replacement = mountRefreshView(
    createPostDetailInteractions(store, scope),
  );
  const unrelated = mountRefreshView(
    createPostDetailInteractions(createStore(), scope),
  );
  const settlement = confirmed("post");
  let finished = false;
  const notified = original.notify(settlement).then(() => {
    finished = true;
  });
  await Promise.resolve();
  expect(replacement.seen).toEqual([settlement]);
  expect(unmounted.seen).toEqual([]);
  expect(unrelated.seen).toEqual([]);
  expect(finished).toBe(false);
  replacement.reads[0]!.resolve(readResult("wrong-post"));
  await notified;
  expect(replacement.applied).toEqual([]);
  expect(finished).toBe(true);
});

test("leaving a view releases the settlement wait and rejects late responses", async () => {
  const store = createStore();
  const interactions = createPostDetailInteractions(store, scope);
  const view = mountRefreshView(interactions);
  const notified = interactions.notify(confirmed("post"));
  await Promise.resolve();
  expect(view.reads).toHaveLength(1);
  view.unmount();
  await notified;
  view.reads[0]!.resolve(readResult("post"));
  await Bun.sleep(0);
  expect(view.applied).toEqual([]);
});

test("navigation and auth changes invalidate a pending refresh in a mounted view", async () => {
  const interactions = createPostDetailInteractions(createStore(), scope);
  const view = mountRefreshView(interactions);
  const previousRoute = interactions.notify(confirmed("post"));
  await Promise.resolve();
  view.advance();
  view.reads[0]!.resolve(readResult("post"));
  await previousRoute;

  let sameScope = true;
  const settlement = { ...confirmed("post"), sameScope: () => sameScope };
  const previousSession = interactions.notify(settlement);
  await Promise.resolve();
  sameScope = false;
  view.reads[1]!.resolve(readResult("post"));
  await previousSession;
  await interactions.notify(settlement);

  expect(view.reads).toHaveLength(2);
  expect(view.applied).toEqual([]);
});
