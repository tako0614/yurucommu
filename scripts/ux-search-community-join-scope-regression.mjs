// Exercise the actual join registry with isolated synthetic stores only.
import { createStore } from "jotai/vanilla";

globalThis.window = {
  history: { state: { _depth: 0 }, length: 1, replaceState() {} },
  location: {
    href: "http://localhost/",
    origin: "http://localhost",
    pathname: "/",
    search: "",
  },
};
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.navigator = { language: "en" };
Bun.plugin({
  name: "search-community-join-registry-observer",
  setup(build) {
    build.onLoad(
      { filter: /searchCommunityJoinRegistry\.ts$/ },
      async (args) => ({
        contents: `${await Bun.file(args.path).text()}\nexport { joinSubscriptions };`,
        loader: "ts",
      }),
    );
  },
});

const settlement = await import("../src/pages/searchSettlement.ts");
const registry = await import("../src/pages/searchCommunityJoinRegistry.ts");
const actions = await import("../src/pages/searchCommunityJoinActions.ts");
const begin = (store, id, _kind, name, label) =>
  registry.beginSearchCommunityJoin(store, {
    id,
    name: name ?? "",
    label: label ?? name ?? "",
  });
const auth = await import("../src/atoms/auth.ts");
const scope = await import("../src/atoms/scope.ts");
const plugin = await import("../src/lib/plugin.ts");
const checks = [];
const check = (name, pass) => checks.push({ name, pass: Boolean(pass) });
const strategy = {
  mode: "self-hosted",
  async login() {
    return { success: false };
  },
};
let prefix = "http://one.local";
let readOrigin = "http://read-one.local";
const transport = {
  credentials: "include",
  getAuthHeaders: () => ({}),
  resolveUrl: (path) =>
    (path === "/api/communities" ? readOrigin : prefix) + path,
};
plugin.registerYurucommuFrontendPlugin({
  apiVersion: 1,
  name: "synthetic-join-scope",
  createAuthStrategy: () => strategy,
  createApiTransport: () => transport,
});
const make = () => {
  const store = createStore();
  store.set(auth.actorAtom, { ap_id: "actor-a" });
  store.set(auth.hostedUserAtom, { id: "hosted-a" });
  store.set(auth.selectedInstanceIdAtom, "instance-a");
  store.set(auth.instancesLoadingAtom, false);
  return store;
};
const first = make();
const second = make();
const original = begin(first, "group-a", "join", "alpha", "Original Alpha");
check("join begins in original scope", original?.sameScope());
check(
  "in-flight metadata contains the original target",
  first.get(registry.pendingSearchJoinOriginalsAtom).get(original.key)?.id ===
    "group-a" &&
    first.get(registry.pendingSearchJoinOriginalsAtom).get(original.key)
      ?.label === "Original Alpha",
);
check(
  "same target cannot be sent again after remount",
  !begin(first, "group-a", "join", "alpha"),
);
check(
  "a different id cannot resend the same original endpoint while it is in flight",
  !begin(first, "replacement-a", "join", "alpha"),
);
check("missing original name cannot be sent", !begin(first, "group-c", "join"));
const other = begin(first, "group-b", "join", "beta");
const separate = begin(second, "group-a", "join", "alpha");
check(
  "another target and another provider remain independent",
  other && separate,
);
registry.endSearchCommunityJoin(first, { ...original, token: Symbol() });
check(
  "wrong token cannot release an in-flight original",
  !begin(first, "group-a", "join", "alpha"),
);
check(
  "wrong token cannot remove the original identity",
  first.get(registry.pendingSearchJoinOriginalsAtom).has(original.key),
);
first.set(auth.actorAtom, { ap_id: "actor-a" });
first.set(auth.hostedUserAtom, { id: "hosted-a" });
check(
  "same identity refresh preserves the original scope",
  original.sameScope(),
);
registry.rememberSearchJoinReceipt(first, original, "renamed", "joined");
check(
  "a different name cannot become the original target receipt",
  !first.get(registry.searchJoinReceiptsAtom).has(original.key),
);
registry.rememberSearchJoinReceipt(first, original, "alpha", "unconfirmed");
registry.endSearchCommunityJoin(first, original);
const receipt = first.get(registry.searchJoinReceiptsAtom).get(original.key);
check(
  "unknown receipt keeps only the original target",
  receipt?.name === "alpha" &&
    receipt.id === "group-a" &&
    receipt.label === "Original Alpha" &&
    !first.get(registry.pendingSearchJoinOriginalsAtom).has(original.key) &&
    receipt.status === "unconfirmed" &&
    receipt.sameScope(),
);
check(
  "unknown receipt prevents a blind retry after remount",
  !begin(first, "group-a", "join", "renamed"),
);
check(
  "an unknown original blocks a different id using the same endpoint name",
  !begin(first, "replacement-a", "join", "alpha"),
);
check(
  "receipt keeps scope tracking live",
  registry.joinSubscriptions.has(first),
);
check(
  "an unconfirmed receipt remains tied to the original target",
  first.get(registry.searchJoinReceiptsAtom).get(original.key) === receipt,
);
check(
  "the original target can be looked up only through the current scope",
  registry.searchJoinReceipt(
    first.get(registry.searchJoinReceiptsAtom),
    original.key,
  ) === receipt &&
    registry.currentSearchJoinReceipt(first, receipt) &&
    registry.hasOtherSearchJoinWithName(
      first.get(registry.pendingSearchJoinOriginalsAtom),
      first.get(registry.searchJoinReceiptsAtom),
      "replacement-a",
      "alpha",
    ) &&
    registry
      .missingSearchJoinOriginals(
        first.get(registry.pendingSearchJoinOriginalsAtom),
        first.get(registry.searchJoinReceiptsAtom),
        new Set(),
      )
      .some((item) => item.id === "group-a" && item.status === "unconfirmed"),
);
first.set(auth.selectedInstanceIdAtom, "instance-b");
first.set(auth.selectedInstanceIdAtom, "instance-a");
check(
  "instance ABA invalidates the original receipt",
  first.get(registry.searchJoinReceiptsAtom).size === 0 &&
    !receipt.sameScope() &&
    !registry.currentSearchJoinReceipt(first, receipt) &&
    registry.searchJoinReceipt(
      first.get(registry.searchJoinReceiptsAtom),
      original.key,
    ) === null,
);
registry.endSearchCommunityJoin(first, other);
registry.endSearchCommunityJoin(second, separate);
check(
  "settled operations release tracking",
  !registry.joinSubscriptions.has(first) &&
    !registry.joinSubscriptions.has(second),
);

const completed = make();
const firstJoin = begin(completed, "group-a", "join", "alpha");
registry.rememberSearchJoinReceipt(completed, firstJoin, "alpha", "joined");
const joinedReceipt = completed
  .get(registry.searchJoinReceiptsAtom)
  .get(firstJoin.key);
check(
  "joined history cannot be replaced while its original lock is held",
  !begin(completed, "group-a", "join", "alpha") &&
    completed.get(registry.searchJoinReceiptsAtom).get(firstJoin.key) ===
      joinedReceipt,
);
registry.endSearchCommunityJoin(completed, firstJoin);
const deliberateJoin = begin(completed, "group-a", "join", "alpha");
check(
  "a deliberate new join replaces terminal history only after acquiring its lock",
  !!deliberateJoin &&
    completed.get(registry.pendingSearchJoinsAtom).get(deliberateJoin.key) ===
      deliberateJoin.token &&
    !completed.get(registry.searchJoinReceiptsAtom).has(deliberateJoin.key),
);
registry.rememberSearchJoinReceipt(
  completed,
  deliberateJoin,
  "alpha",
  "unconfirmed",
);
registry.endSearchCommunityJoin(completed, deliberateJoin);
check(
  "a later unknown result cannot reuse the terminal-history exception",
  !begin(completed, "group-a", "join", "alpha"),
);

const loading = make();
const held = begin(loading, "group-a", "join", "alpha");
loading.set(auth.instancesLoadingAtom, true);
check("loading refuses a new join", !begin(loading, "group-b", "join", "beta"));
let delivered = 0;
const pending = settlement.settleSearchWhenReady(
  loading,
  registry.searchJoinScopeAtom,
  held.sameScope,
  () => delivered++,
);
await Promise.resolve();
check(
  "observed loading holds the outcome and pending lock",
  delivered === 0 && !begin(loading, "group-a", "join", "alpha"),
);
loading.set(auth.instancesLoadingAtom, false);
await pending;
check("unchanged scope receives the original outcome once", delivered === 1);
registry.endSearchCommunityJoin(loading, held);
const stale = begin(loading, "group-c", "join", "gamma");
loading.set(auth.instancesLoadingAtom, true);
let staleDelivered = 0;
const stalePending = settlement.settleSearchWhenReady(
  loading,
  registry.searchJoinScopeAtom,
  stale.sameScope,
  () => staleDelivered++,
);
loading.set(auth.actorAtom, { ap_id: "actor-b" });
check(
  "actor switch removes the pending original from the new scope",
  loading.get(registry.pendingSearchJoinOriginalsAtom).size === 0 &&
    loading.get(registry.pendingSearchJoinsAtom).has(stale.key),
);
await stalePending;
loading.set(auth.actorAtom, { ap_id: "actor-a" });
loading.set(auth.instancesLoadingAtom, false);
registry.rememberSearchJoinReceipt(loading, stale, "gamma", "joined");
check(
  "actor ABA discards stale delivery and receipt",
  staleDelivered === 0 &&
    loading.get(registry.searchJoinReceiptsAtom).size === 0,
);
registry.endSearchCommunityJoin(loading, stale);
const changedUrl = begin(loading, "group-d", "join", "delta");
registry.rememberSearchJoinReceipt(loading, changedUrl, "delta", "pending");
prefix = "http://two.local";
check(
  "transport change invalidates settlement and reminder",
  !changedUrl.sameScope() &&
    !loading
      .get(registry.searchJoinReceiptsAtom)
      .get(changedUrl.key)
      ?.sameScope(),
);
registry.endSearchCommunityJoin(loading, changedUrl);
loading.set(auth.actorAtom, { ap_id: "actor-b" });
check(
  "scope change clears receipt and releases tracking",
  loading.get(registry.searchJoinReceiptsAtom).size === 0 &&
    !registry.joinSubscriptions.has(loading),
);

// Use the SDK's actual GET and the join action's refresh callback, replacing
// only the network with a deferred synthetic response. POST destinations stay
// fixed while the plugin's GET destination changes.
const savedFetch = globalThis.fetch;
const savedError = console.error;
console.error = () => {};
async function readScenario({ change, reject, loading: waitForSelection }) {
  readOrigin = "http://read-one.local";
  const store = make();
  const attempt = begin(store, "group-read", "join", "read-name");
  const token = Symbol();
  store.set(registry.searchJoinScopeReadAtom, token);
  const oldRows = [{ ap_id: "original-scope-sentinel" }];
  store.set(scope.scopeCommunitiesAtom, oldRows);
  const watchedAtoms = [];
  if (waitForSelection) {
    const subscribe = store.sub;
    store.sub = (atom, listener) => {
      watchedAtoms.push(atom);
      return subscribe(atom, listener);
    };
  }
  let toastList = [];
  let resolveRead;
  let rejectRead;
  let requestedUrl;
  globalThis.fetch = (url, options) => {
    requestedUrl = String(url);
    if (options?.method && options.method !== "GET")
      throw new Error("unexpected synthetic write");
    return new Promise((resolve, reject) => {
      resolveRead = resolve;
      rejectRead = reject;
    });
  };
  const callback = actions.createSearchCommunityJoinActions({
    store,
    applyJoinAcknowledgement: () => {
      throw new Error("unexpected list update");
    },
    language: () => "en",
    t: (key) => key,
    setToasts: (update) => {
      toastList = typeof update === "function" ? update(toastList) : update;
    },
    isMounted: () => true,
  }).refreshCurrentJoinScopes;
  const pendingRead = callback(token, attempt.sameScope, {
    label: "Original",
    name: "read-name",
  });
  for (let i = 0; i < 30 && !resolveRead; i++) await Promise.resolve();
  if (!resolveRead) throw new Error("the actual SDK read was not issued");
  if (waitForSelection) store.set(auth.instancesLoadingAtom, true);
  if (change && !waitForSelection) readOrigin = "http://read-two.local";
  if (reject) rejectRead(new Error("synthetic read failure"));
  else
    resolveRead(
      new Response(JSON.stringify({ communities: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  if (waitForSelection) {
    for (let i = 0; i < 30 && watchedAtoms.length < 3; i++)
      await Promise.resolve();
    readOrigin = "http://read-two.local";
    store.set(auth.instancesLoadingAtom, false);
  }
  await pendingRead;
  const result = {
    originalRequested: requestedUrl === "http://read-one.local/api/communities",
    postScopeCurrent: attempt.sameScope(),
    oldRowsPreserved: store.get(scope.scopeCommunitiesAtom) === oldRows,
    toasts: toastList.length,
    watchedAtoms,
  };
  registry.endSearchCommunityJoin(store, attempt);
  return result;
}
try {
  const changed = await readScenario({ change: true });
  check("actual GET used the original read URL", changed.originalRequested);
  check("GET-only change preserves the POST scope", changed.postScopeCurrent);
  check(
    "GET-only change cannot replace the original list",
    changed.oldRowsPreserved,
  );
  const current = await readScenario({});
  check("unchanged read still refreshes the list", !current.oldRowsPreserved);
  const failed = await readScenario({ reject: true });
  check(
    "current read failure remains visible",
    failed.oldRowsPreserved && failed.toasts === 1,
  );
  const staleFailed = await readScenario({ change: true, reject: true });
  check(
    "stale read failure cannot affect the new connection",
    staleFailed.oldRowsPreserved && staleFailed.toasts === 0,
  );
  const delayed = await readScenario({ change: true, loading: true });
  check(
    "waiting join reads watch loading, their own scope, and logout in order",
    delayed.watchedAtoms.length === 3 &&
      delayed.watchedAtoms[0] === auth.instancesLoadingAtom &&
      delayed.watchedAtoms[1] === registry.searchJoinScopeAtom &&
      delayed.watchedAtoms[2] === auth.logoutBusyAtom,
  );
  check(
    "GET change during connection selection cannot publish the old list",
    delayed.oldRowsPreserved,
  );
} finally {
  globalThis.fetch = savedFetch;
  console.error = savedError;
}

const api = await import("../src/lib/api.ts");
const order = [];
const reentrantTarget = {
  id: "group-order",
  name: "before",
  label: "Order probe",
};
plugin.registerYurucommuFrontendPlugin({
  apiVersion: 1,
  name: "synthetic-join-connection-order",
  createAuthStrategy: () => {
    order.push("strategy");
    reentrantTarget.name = "after strategy";
    return strategy;
  },
});
api.setYurucommuApiTransportResolver(() => {
  order.push("transport");
  reentrantTarget.name = "after transport";
  return {
    ...transport,
    resolveUrl(path) {
      order.push(path);
      return transport.resolveUrl(path);
    },
  };
});
const orderStore = make();
try {
  const attempt = registry.beginSearchCommunityJoin(
    orderStore,
    reentrantTarget,
  );
  check(
    "join builds its path after strategy and transport acquisition",
    attempt &&
      order.join(",") ===
        "strategy,transport,/api/communities/after%20transport/join",
  );
  if (attempt) registry.endSearchCommunityJoin(orderStore, attempt);
} finally {
  api.setYurucommuApiTransportResolver(plugin.getApiTransport);
}

console.log(
  JSON.stringify(
    {
      scope:
        "actual join registry and SearchPage read callback; synthetic identity and transport",
      checks,
    },
    null,
    2,
  ),
);
process.exit(checks.every((item) => item.pass) ? 0 : 1);
