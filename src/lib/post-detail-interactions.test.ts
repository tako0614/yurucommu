import { expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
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

test("a newer view refresh or local write supersedes only the matching read", () => {
  const store = createStore();
  const scope = () => ["alice", null, null] as const;
  const view = createPostDetailInteractions(store, scope);
  const otherView = createPostDetailInteractions(store, scope);
  const first = view.beginRefresh("like", "post");
  const next = view.beginRefresh("like", "post");
  const repost = view.beginRefresh("repost", "post");
  const other = otherView.beginRefresh("like", "post");
  expect(first()).toBe(false);
  expect(next()).toBe(true);
  expect(view.begin("like", "post")).not.toBeNull();
  expect(next()).toBe(false);
  expect(repost()).toBe(true);
  expect(other()).toBe(true);
});

test("settlement reaches the mounted view and waits for its refresh", async () => {
  const store = createStore();
  const scope = () => ["alice", null, null] as const;
  const originalView = createPostDetailInteractions(store, scope);
  const replacement = createPostDetailInteractions(store, scope);
  const unrelated = createPostDetailInteractions(createStore(), scope);
  const seen: InteractionSettlement[] = [];
  const unexpected: string[] = [];
  const unsubscribe = originalView.observe(() => {
    unexpected.push("unmounted");
  });
  unsubscribe();
  unrelated.observe(() => {
    unexpected.push("other provider");
  });
  const activeRefresh = Promise.withResolvers<void>();
  replacement.observe((settlement) => {
    seen.push(settlement);
    return activeRefresh.promise;
  });
  replacement.observe(() => Promise.reject(new Error("another view failed")));
  const settlement: InteractionSettlement = {
    kind: "bookmark",
    targetId: "reply",
    parentId: "post",
    sameScope: () => true,
  };
  let finished = false;
  const notified = originalView.notify(settlement).then(() => {
    finished = true;
  });
  await Promise.resolve();
  expect(seen).toEqual([settlement]);
  expect(unexpected).toEqual([]);
  expect(finished).toBe(false);
  activeRefresh.resolve();
  await notified;
  expect(finished).toBe(true);
});
