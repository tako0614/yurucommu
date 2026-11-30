import { expect, test } from "bun:test";

// Exercise the result owner directly and retain the existing page-wiring probe.
// There is no DOM test runtime in this package; the page probe replaces only
// its JSX return, while both modes run the real controller callbacks and effects.
// Any other JSX is compiled but throws if the probe invokes it.
// Module mocks remain in a child process so they cannot leak into other tests.
const childSource = String.raw`
import { mock } from "bun:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createRoot, createSignal } from "solid-js";

const target = __TARGET__;
const controllerTarget = __CONTROLLER__;
const mode = __MODE__;
const targetUrl = pathToFileURL(target);
const fields = [
  "performSearch", "resortUsers", "resortPosts", "toggleIncludeRemote",
  "acceptRemoteHandlePrompt", "resetSearch", "searchingRemote", "searching",
  "searchUsersResult", "searchError", "lastQuery", "includeRemote",
  "changePostsSort", "loadMoreUsers", "loadMorePosts", "loadingMore", "searchPostsResult",
];
let returnReplacements = 0;
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.removeEventListener = events.removeEventListener.bind(events);
globalThis.__searchProbeJsx = () => { throw new Error("unexpected JSX invocation outside the page render"); };
let networkCalls = 0;
globalThis.fetch = () => { networkCalls++; throw new Error("unexpected_network"); };

if (mode === "page") Bun.plugin({
  name: "search-page-controller-probe",
  setup(builder) {
    builder.onLoad({ filter: /\/SearchPage\.tsx$/ }, async ({ path }) => {
      assert.equal(path, target);
      const source = await Bun.file(path).text();
      const transformed = ts.transpileModule(source, {
        fileName: path,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          jsxFactory: "globalThis.__searchProbeJsx",
          jsxFragmentFactory: "globalThis.__searchProbeFragment",
          verbatimModuleSyntax: false,
        },
        transformers: {
          before: [(context) => {
            const visit = (node) => {
              if (ts.isFunctionDeclaration(node) && node.name?.text === "SearchPage") {
                assert.ok(node.body);
                const statements = node.body.statements.map((statement) => {
                  if (!ts.isReturnStatement(statement)) return statement;
                  let expression = statement.expression;
                  while (expression && ts.isParenthesizedExpression(expression)) {
                    expression = expression.expression;
                  }
                  assert.ok(expression && ts.isJsxElement(expression));
                  returnReplacements++;
                  return ts.factory.createReturnStatement(
                    ts.factory.createObjectLiteralExpression(
                      fields.map((name) => ts.factory.createShorthandPropertyAssignment(name)),
                    ),
                  );
                });
                return ts.factory.updateFunctionDeclaration(
                  node, node.modifiers, node.asteriskToken, node.name,
                  node.typeParameters, node.parameters, node.type,
                  ts.factory.updateBlock(node.body, statements),
                );
              }
              return ts.visitEachChild(node, visit, context);
            };
            return (root) => ts.visitNode(root, visit);
          }],
        },
      });
      assert.equal(returnReplacements, 1);
      return { contents: transformed.outputText, loader: "js" };
    });
  },
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const until = async (predicate) => {
  for (let i = 0; i < 60; i++) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error("expected deferred boundary was not reached");
};
const localActor = (query) => ({ ap_id: "local:" + query });
const remoteActor = (query) => ({ ap_id: "remote:" + query });
let fixture;
const searchPostPage = (endpoint, query, options) => {
  fixture.postCalls.push({ endpoint, query, ...options });
  return Promise.resolve(fixture.postPages.shift() ?? { items: [], hasMore: false });
};
const forbiddenEffect = () => { throw new Error("unexpected_effect"); };
mock.module(new URL("../lib/api.ts", targetUrl).pathname, () => ({
  ApiError: class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  },
  apiPost: forbiddenEffect,
  fetchCommunities: async () => [],
  fetchCommunity: async () => null,
  fetchFollowing: async () => ({ actors: [] }),
  fetchTrendingHashtags: async () => [],
  searchActors(query, options) {
    const owner = fixture;
    owner.localCalls.push(query);
    owner.actorCalls.push({ query, ...options });
    if (owner.failNextLocal) {
      owner.failNextLocal = false;
      return Promise.reject(new Error("synthetic_local_failure"));
    }
    if (owner.holdNextLocal) {
      owner.holdNextLocal = false;
      const gate = deferred();
      owner.locals.push({ query, ...gate });
      return gate.promise;
    }
    return Promise.resolve(owner.actorPages.shift() ?? { items: [localActor(query)], hasMore: false });
  },
  searchPosts: (query, options) => searchPostPage("posts", query, options),
  searchHashtag: (query, options) => searchPostPage("hashtag", query, options),
  searchRemote(query) {
    const gate = deferred();
    fixture.remotes.push({ query, ...gate });
    return gate.promise;
  },
  follow: forbiddenEffect, joinCommunity: forbiddenEffect,
  likePost: forbiddenEffect, unlikePost: forbiddenEffect,
  getYurucommuApiTransport: forbiddenEffect,
}));
mock.module(new URL("../hooks/useRequiredActor.ts", targetUrl).pathname, () => ({
  useRequiredActor: () => ({ ap_id: "actor:synthetic-test" }),
}));
mock.module(new URL("../lib/i18n.tsx", targetUrl).pathname, () => ({
  useI18n: () => ({ t: (key) => key, language: () => "en" }),
}));
mock.module(new URL("../atoms/scope.ts", targetUrl).pathname, () => ({
  refreshScopesAtom: {}, scopeCommunitiesAtom: {},
}));
mock.module(new URL("../atoms/auth.ts", targetUrl).pathname, () => ({
  actorAtom: {}, authSessionEpochAtom: {}, hostedUserAtom: {},
  instancesLoadingAtom: {}, logoutBusyAtom: {}, selectedInstanceIdAtom: {},
}));
mock.module("solid-jotai", () => ({
  useStore: () => ({ get: forbiddenEffect, set: forbiddenEffect, sub: forbiddenEffect }),
  useAtomValue: () => () => [],
  useSetAtom: () => {
    const owner = fixture;
    return (update) => { owner.toasts = typeof update === "function" ? update(owner.toasts) : update; };
  },
}));
mock.module("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/search", search: "", state: {} }),
  useNavigate: () => () => {},
  useSearchParams: () => {
    const owner = fixture;
    const [params, setParams] = createSignal({ search: "", tab: "users" });
    owner.navigate = (search) => setParams({ search, tab: "users" });
    return [
      { get search() { return params().search; }, get tab() { return params().tab; } },
      (patch) => setParams((current) => ({ ...current, ...patch })),
    ];
  },
  A: () => null,
}));
mock.module(new URL("../components/MediaLightbox.tsx", targetUrl).pathname, () => ({
  useMediaLightbox: () => ({}), AttachmentGrid: () => null, MediaLightbox: () => null,
}));

const { createSearchResults } = await import(controllerTarget);
const makeView = mode === "page"
  ? (await import(target)).SearchPage
  : () => createSearchResults({
      communities: () => [],
      t: (key) => key,
      setToasts: (update) => {
        const owner = fixture;
        owner.toasts = typeof update === "function" ? update(owner.toasts) : update;
      },
    });
const results = [];
const errors = [];
console.error = (...args) => errors.push(String(args[0]));
async function scenario(name, run) {
  fixture = { remotes: [], locals: [], localCalls: [], actorCalls: [], actorPages: [], postCalls: [], postPages: [], pagers: [], toasts: [], tasks: [] };
  const owner = fixture;
  let dispose;
  const view = createRoot((release) => { dispose = release; return makeView(); });
  const call = (name, ...args) => {
    const task = Promise.resolve(view[name](...args));
    owner.tasks.push(task);
    return task;
  };
  try {
    await flush();
    await run({ owner, view, call, dispose });
    results.push({ name, pass: true });
  } catch (error) {
    results.push({ name, pass: false, message: String(error.message) });
  } finally {
    dispose();
    for (const item of owner.locals) item.resolve({ items: [localActor(item.query)], hasMore: false });
    for (const item of owner.remotes) item.resolve([remoteActor(item.query)]);
    for (const pager of owner.pagers) pager.resolve({ items: [], hasMore: false });
    await Promise.allSettled(owner.tasks);
    await flush();
  }
}
const startRemote = async (context, query) => {
  if (!context.view.includeRemote()) context.view.toggleIncludeRemote();
  const task = context.call("performSearch", query);
  await until(() => context.owner.remotes.some((item) => item.query === query));
  return { task, request: context.owner.remotes.findLast((item) => item.query === query) };
};
const holdPage = (owner, pages) => {
  const pager = deferred();
  owner.pagers.push(pager);
  pages.push(pager.promise);
  return pager;
};

for (const outcome of ["success", "failure"]) {
  await scenario("stale " + outcome + " preserves the newer pending lookup", async (context) => {
    const old = await startRemote(context, "old@fixture.invalid");
    const current = await startRemote(context, "new@fixture.invalid");
    if (outcome === "success") old.request.resolve([remoteActor("stale")]);
    else old.request.reject(new Error("synthetic_old_failure"));
    await old.task;
    assert.equal(context.view.searchingRemote(), true);
    assert.deepEqual(context.view.searchUsersResult(), [localActor("new@fixture.invalid")]);
    assert.equal(context.owner.toasts.length, 0);
    current.request.resolve([remoteActor("new")]);
    await current.task;
    assert.deepEqual(context.view.searchUsersResult(), [localActor("new@fixture.invalid"), remoteActor("new")]);
    assert.equal(context.view.searchingRemote(), false);
  });
}
for (const failLocal of [false, true]) {
  await scenario("new plain query clears old loading, local failure=" + failLocal, async (context) => {
    const old = await startRemote(context, "old@fixture.invalid");
    context.owner.failNextLocal = failLocal;
    const searching = context.call("performSearch", "plain");
    assert.equal(context.view.searchingRemote(), false);
    await searching;
    assert.equal(context.view.searchingRemote(), false);
    assert.equal(Boolean(context.view.searchError()), failLocal);
    old.request.resolve([remoteActor("stale")]);
    await old.task;
    assert.equal(context.view.searchingRemote(), false);
  });
}
await scenario("posts sort clears the old generation's loading", async (context) => {
  const old = await startRemote(context, "old@fixture.invalid");
  const sorting = context.call("resortPosts", "old@fixture.invalid");
  assert.equal(context.view.searchingRemote(), false);
  await sorting;
  assert.equal(context.view.searchingRemote(), false);
  old.request.resolve([remoteActor("stale")]);
  await old.task;
  assert.equal(context.view.searchingRemote(), false);
});
for (const [rawQuery, endpoint] of [[" #deploy ", "hashtag"], [" deploy ", "posts"]]) {
  await scenario(endpoint + " preserves the endpoint across search, pagination, and sort", async ({ owner, view, call }) => {
    const first = { ap_id: "post:first" };
    const next = { ap_id: "post:next" };
    const popular = { ap_id: "post:popular" };
    owner.postPages.push(
      { items: [first], hasMore: true },
      { items: [first, next], hasMore: false },
      { items: [popular], hasMore: false },
    );
    await call("performSearch", rawQuery);
    assert.deepEqual(view.searchPostsResult(), [first]);
    await call("loadMorePosts");
    assert.deepEqual(view.searchPostsResult(), [first, next]);
    view.changePostsSort("popular");
    await until(() => !view.searching());
    assert.deepEqual(view.searchPostsResult(), [popular]);
    assert.deepEqual(owner.postCalls, [
      { endpoint, query: "deploy", sort: "recent", offset: 0, limit: 20 },
      { endpoint, query: "deploy", sort: "recent", offset: 1, limit: 20 },
      { endpoint, query: "deploy", sort: "popular", offset: 0, limit: 20 },
    ]);
    assert.deepEqual(owner.localCalls, [rawQuery.trim()]);
  });
}
await scenario("pagination shares its busy guard and advances the inward cursor by raw rows", async (context) => {
  const { owner, view, call } = context;
  const query = "owner@fixture.invalid";
  const local = localActor(query);
  const remote = remoteActor(query);
  const next = localActor("next");
  const post = { ap_id: "post:first" };
  owner.actorPages.push({ items: [local], hasMore: true });
  owner.postPages.push({ items: [post], hasMore: true });
  const initial = await startRemote(context, query);
  initial.request.resolve([local, remote, remote]);
  await initial.task;
  assert.deepEqual(view.searchUsersResult(), [local, remote]);

  const users = holdPage(owner, owner.actorPages);
  const usersTask = call("loadMoreUsers");
  assert.equal(view.loadingMore(), true);
  await call("loadMorePosts");
  assert.equal(owner.postCalls.length, 1);
  users.resolve({ items: [local, remote, next], hasMore: true });
  await usersTask;
  assert.deepEqual(view.searchUsersResult(), [local, remote, next]);
  owner.actorPages.push({ items: [next], hasMore: false });
  await call("loadMoreUsers");
  assert.deepEqual(owner.actorCalls.map(({ offset }) => offset), [0, 1, 4]);
  assert.deepEqual(view.searchUsersResult(), [local, remote, next]);

  const laterPost = { ap_id: "post:later" };
  owner.postPages.push(
    { items: [post, laterPost], hasMore: true },
    { items: [], hasMore: false },
  );
  let settled = false;
  const immediate = call("loadMorePosts");
  void immediate.then(() => { settled = true; });
  assert.equal(view.loadingMore(), true);
  await Promise.resolve();
  assert.equal(view.loadingMore(), false);
  assert.equal(settled, false);
  await immediate;
  assert.equal(settled, true);
  assert.deepEqual(view.searchPostsResult(), [post, laterPost]);
  await call("loadMorePosts");
  assert.deepEqual(owner.postCalls.map(({ offset }) => offset), [0, 1, 3]);
});

for (const outcome of ["success", "failure"]) {
  await scenario("stale user pagination " + outcome + " leaves a current post page busy", async ({ owner, view, call }) => {
    owner.actorPages.push({ items: [localActor("old")], hasMore: true });
    await call("performSearch", "old");
    const stale = holdPage(owner, owner.actorPages);
    const staleTask = call("loadMoreUsers");
    assert.equal(view.loadingMore(), true);

    const post = { ap_id: "post:current" };
    owner.actorPages.push({ items: [localActor("current")], hasMore: true });
    owner.postPages.push({ items: [post], hasMore: true });
    await call("performSearch", "current");
    const current = holdPage(owner, owner.postPages);
    const currentTask = call("loadMorePosts");
    const actorRequests = owner.actorCalls.length;
    await call("loadMoreUsers");
    assert.equal(owner.actorCalls.length, actorRequests);
    const before = errors.length;
    if (outcome === "failure") stale.reject(new Error("stale user page"));
    else stale.resolve({ items: [localActor("stale")], hasMore: false });
    await staleTask;
    assert.deepEqual(errors.slice(before), outcome === "failure" ? ["Load more users failed:"] : []);
    assert.deepEqual(view.searchUsersResult(), [localActor("current")]);
    assert.equal(view.loadingMore(), true);
    assert.deepEqual(owner.toasts, []);

    current.reject(new Error("current post page"));
    await currentTask;
    assert.equal(errors.at(-1), "Load more posts failed:");
    assert.deepEqual(owner.toasts.map(({ message }) => message), ["common.error"]);
    assert.equal(view.loadingMore(), false);
    assert.deepEqual(view.searchPostsResult(), [post]);
  });
}
await scenario("users sort owns its new remote loading", async (context) => {
  const old = await startRemote(context, "old@fixture.invalid");
  const sorting = context.call("resortUsers", "old@fixture.invalid");
  assert.equal(context.view.searchingRemote(), false);
  await until(() => context.owner.remotes.length === 2);
  old.request.resolve([remoteActor("stale")]);
  await old.task;
  assert.equal(context.view.searchingRemote(), true);
  assert.deepEqual(context.view.searchUsersResult(), [localActor("old@fixture.invalid")]);
  context.owner.remotes[1].resolve([remoteActor("sorted")]);
  await sorting;
  assert.equal(context.view.searchingRemote(), false);
});
for (const action of ["toggleIncludeRemote", "acceptRemoteHandlePrompt"]) {
  await scenario(action + " and local completion share one lookup", async (context) => {
    context.owner.holdNextLocal = true;
    const searching = context.call("performSearch", "one@fixture.invalid");
    await until(() => context.owner.locals.length === 1);
    context.view[action]();
    await until(() => context.owner.remotes.length === 1);
    context.owner.locals[0].resolve({ items: [localActor("one@fixture.invalid")], hasMore: false });
    await until(() => context.owner.remotes.length > 1 || !context.view.searching());
    assert.equal(context.owner.remotes.length, 1);
    assert.equal(context.view.searchingRemote(), true);
    context.owner.remotes[0].resolve([remoteActor("one")]);
    await searching;
    await flush();
    assert.equal(context.view.searchingRemote(), false);
    assert.deepEqual(context.view.searchUsersResult(), [localActor("one@fixture.invalid"), remoteActor("one")]);
  });
}
await scenario("clear invalidates a pending remote result", async (context) => {
  const old = await startRemote(context, "old@fixture.invalid");
  context.view.resetSearch();
  assert.equal(context.view.searchingRemote(), false);
  old.request.resolve([remoteActor("stale")]);
  await old.task;
  assert.deepEqual(context.view.searchUsersResult(), []);
  assert.equal(context.view.lastQuery(), "");
  assert.equal(context.owner.toasts.length, 0);
});
await scenario("the actual route effect and cleanup fence stale work", async (context) => {
  context.owner.navigate("route@fixture.invalid");
  await until(() => context.view.lastQuery() === "route@fixture.invalid" && !context.view.searching());
  assert.deepEqual(context.owner.localCalls, ["route@fixture.invalid"]);
  const old = await startRemote(context, "old@fixture.invalid");
  const before = [...context.view.searchUsersResult()];
  context.dispose();
  context.owner.navigate("after-dispose");
  old.request.resolve([remoteActor("stale")]);
  await old.task;
  await flush();
  assert.deepEqual(context.view.searchUsersResult(), before);
  assert.equal(context.owner.localCalls.includes("after-dispose"), false);
  assert.equal(context.owner.toasts.length, 0);
});
await scenario("turning remote off starts no additional lookup", async (context) => {
  const current = await startRemote(context, "one@fixture.invalid");
  context.view.toggleIncludeRemote();
  assert.equal(context.view.includeRemote(), false);
  assert.equal(context.owner.remotes.length, 1);
  current.request.resolve([remoteActor("one")]);
  await current.task;
  assert.equal(context.view.searchingRemote(), false);
  assert.equal(context.owner.remotes.length, 1);
});
await scenario("current remote failure clears loading and emits one toast", async (context) => {
  const current = await startRemote(context, "one@fixture.invalid");
  current.request.reject(new Error("synthetic_current_failure"));
  await current.task;
  assert.equal(context.view.searchingRemote(), false);
  assert.equal(context.owner.toasts.length, 1);
  assert.equal(context.owner.toasts[0].message, "search.remoteSearchFailed");
});
assert.equal(networkCalls, 0);
assert.equal(returnReplacements, mode === "page" ? 1 : 0);
console.log(JSON.stringify({ mode, results, networkCalls, returnReplacements }));
process.exitCode = results.every((item) => item.pass) ? 0 : 1;
`;

for (const mode of ["controller", "page"] as const)
  test(`${mode} preserves search dispatch and generation-owned remote loading`, async () => {
    const target = new URL("./SearchPage.tsx", import.meta.url).pathname;
    const controller = new URL("./searchResults.ts", import.meta.url).pathname;
    const child = Bun.spawn(
      [
        process.execPath,
        "--conditions=browser",
        "--eval",
        childSource
          .replace("__TARGET__", JSON.stringify(target))
          .replace("__CONTROLLER__", JSON.stringify(controller))
          .replace("__MODE__", JSON.stringify(mode)),
      ],
      {
        cwd: new URL("../../", import.meta.url).pathname,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const watchdog = setTimeout(() => child.kill(), 20_000);
    try {
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect({ stdout, stderr, exit }).toMatchObject({ exit: 0 });
      const result = JSON.parse(stdout) as {
        results: { name: string; pass: boolean; message?: string }[];
        networkCalls: number;
        returnReplacements: number;
        mode: string;
      };
      expect(result.results).toHaveLength(17);
      expect(result.results.filter((item) => !item.pass)).toEqual([]);
      expect(result.networkCalls).toBe(0);
      expect(result.returnReplacements).toBe(mode === "page" ? 1 : 0);
      expect(result.mode).toBe(mode);
      console.log(stdout.trim());
    } finally {
      clearTimeout(watchdog);
      if (child.exitCode === null) child.kill();
      await child.exited;
    }
  }, 30_000);
