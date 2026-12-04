import { expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
import type { Actor } from "../types/index.ts";

function actor(name: string): Actor {
  return {
    ap_id: `https://draft.example.test/ap/users/${name}`,
    username: `${name}@draft.example.test`,
    preferred_username: name,
    name,
    summary: null,
    icon_url: null,
    header_url: null,
    follower_count: 0,
    following_count: 0,
    post_count: 0,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

type Harness = {
  values: Map<string, string>;
  auth: typeof import("./auth.ts");
  composer: typeof import("./post-composer.ts");
  plugin: typeof import("../lib/plugin.ts");
  requests: string[];
  mount: (name: string) => ReturnType<typeof createStore>;
  denyWrites: (denied: boolean) => void;
  origin: (origin: string) => void;
};

async function withDrafts(run: (h: Harness) => void | Promise<void>) {
  const descriptors = new Map(
    ["localStorage", "location", "navigator", "fetch"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const values = new Map<string, string>();
  const unsubs: Array<() => void> = [];
  let denied = false;
  let plugin: Harness["plugin"] | undefined;
  const requests: string[] = [];
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (denied) throw new Error("Storage write denied");
          values.set(key, value);
        },
      },
    });
    const origin = (value: string) =>
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: new URL(value),
      });
    origin("https://draft.example.test/");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { language: "en-US" },
    });
    plugin = await import("../lib/plugin.ts");
    plugin.clearYurucommuFrontendPlugin();
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      value: async (input: RequestInfo | URL) => {
        requests.push(String(input));
        return new Response("Unexpected fixture request", { status: 500 });
      },
    });
    const auth = await import("./auth.ts");
    const composer = await import("./post-composer.ts");
    const mount = (name: string) => {
      const store = createStore();
      store.set(auth.actorAtom, actor(name));
      for (const field of [
        composer.postContentAtom,
        composer.postSummaryAtom,
        composer.postVisibilityAtom,
      ])
        unsubs.push(store.sub(field, () => {}));
      return store;
    };
    await run({
      plugin,
      requests,
      values,
      auth,
      composer,
      mount,
      denyWrites: (value) => {
        denied = value;
      },
      origin,
    });
  } finally {
    unsubs.forEach((stop) => stop());
    plugin?.clearYurucommuFrontendPlugin();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

const draftOf = (
  store: ReturnType<typeof createStore>,
  composer: Harness["composer"],
) => ({
  content: store.get(composer.postContentAtom),
  summary: store.get(composer.postSummaryAtom),
  visibility: store.get(composer.postVisibilityAtom),
});
const empty = { content: "", summary: "", visibility: "public" as const };
const aliceDraft = {
  content: "Alice private unsent text",
  summary: "Alice warning",
  visibility: "followers" as const,
};
function writeDraft(
  store: ReturnType<typeof createStore>,
  composer: Harness["composer"],
  draft = aliceDraft,
) {
  store.set(composer.postContentAtom, draft.content);
  store.set(composer.postSummaryAtom, draft.summary);
  store.set(composer.postVisibilityAtom, draft.visibility);
}

test("the product composer does not hydrate another actor's text, warning or audience after reload", async () => {
  await withDrafts(({ values, composer, mount }) => {
    const a = mount("alice");
    writeDraft(a, composer);
    const originalBytes = [...values];
    // Fresh stores exercise the actual product's reload boundary. Only the
    // browser storage port and observed identities are synthetic.
    const b = mount("bob");
    expect(b.get(composer.postContentAtom)).toBe("");
    expect(b.get(composer.postSummaryAtom)).toBe("");
    expect(b.get(composer.postVisibilityAtom)).toBe("public");
    expect([...values]).toEqual(originalBytes);
    expect(draftOf(mount("alice"), composer)).toEqual(aliceDraft);
  });
});

test("actor, instance and hosted-user switches immediately select only their own draft", async () => {
  await withDrafts(({ values, auth, composer, mount }) => {
    const store = mount("alice");
    writeDraft(store, composer);
    const originalBytes = [...values];
    store.set(auth.actorAtom, actor("bob"));
    expect(draftOf(store, composer)).toEqual(empty);
    store.set(auth.actorAtom, actor("alice"));
    expect(draftOf(store, composer)).toEqual(aliceDraft);
    store.set(auth.selectedInstanceIdAtom, "another-instance");
    expect(draftOf(store, composer)).toEqual(empty);
    store.set(auth.selectedInstanceIdAtom, null);
    expect(draftOf(store, composer)).toEqual(aliceDraft);
    store.set(auth.hostedUserAtom, {
      id: "another-user",
      username: "other@example.test",
    });
    expect(draftOf(store, composer)).toEqual(empty);
    store.set(auth.hostedUserAtom, null);
    expect(draftOf(store, composer)).toEqual(aliceDraft);
    store.set(auth.actorAtom, { ...actor("alice"), name: "Updated profile" });
    expect(draftOf(store, composer)).toEqual(aliceDraft);
    expect([...values]).toEqual(originalBytes);
  });
});

test("another API origin cannot hydrate the same actor's saved draft", async () => {
  await withDrafts(({ values, composer, mount, origin }) => {
    writeDraft(mount("alice"), composer);
    const originalBytes = [...values];
    origin("https://another.example.test/");
    expect(draftOf(mount("alice"), composer)).toEqual(empty);
    expect([...values]).toEqual(originalBytes);
    origin("https://draft.example.test/");
    expect(draftOf(mount("alice"), composer)).toEqual(aliceDraft);
  });
});

test("legacy bytes never auto-hydrate, move or disappear and can only be explicitly exported", async () => {
  await withDrafts(({ values, auth, composer, mount }) => {
    const legacy = {
      "compose.draft.content": JSON.stringify("unassigned secret"),
      "compose.draft.summary": ' "unassigned warning" ',
      "compose.draft.visibility": JSON.stringify("direct"),
    };
    Object.entries(legacy).forEach(([key, value]) => values.set(key, value));
    const store = mount("bob");
    expect(draftOf(store, composer)).toEqual(empty);
    expect(store.get(composer.postDraftRecoveryStatusAtom)).toEqual({
      required: false,
      notice: null,
      legacyAvailable: true,
    });
    expect([...values]).toEqual(Object.entries(legacy));
    const backup = store.set(composer.exportLegacyPostDraftAtom);
    expect(backup).toBe(
      JSON.stringify(
        { format: "yurucommu-unassigned-draft-v1", fields: legacy },
        null,
        2,
      ),
    );
    expect([...values]).toEqual(Object.entries(legacy));
    values.set("compose.draft.content", "damaged-json");
    const damaged = store.set(composer.exportLegacyPostDraftAtom);
    expect(JSON.parse(damaged!).fields["compose.draft.content"]).toBe(
      "damaged-json",
    );
    values.delete("compose.draft.summary");
    const partial = store.set(composer.exportLegacyPostDraftAtom);
    expect(JSON.parse(partial!).fields).toEqual({
      "compose.draft.content": "damaged-json",
      "compose.draft.summary": null,
      "compose.draft.visibility": legacy["compose.draft.visibility"],
    });
    expect(draftOf(store, composer)).toEqual(empty);
    const partialBytes = [...values];
    store.set(auth.actorAtom, null);
    expect(store.set(composer.exportLegacyPostDraftAtom)).toBeNull();
    expect([...values]).toEqual(partialBytes);
  });
});

test("unsaved memory and storage failure stay with their original actor", async () => {
  await withDrafts(async ({ auth, composer, mount, denyWrites }) => {
    const { tAtom } = await import("../i18n/state.ts");
    const store = mount("alice");
    denyWrites(true);
    writeDraft(store, composer);
    expect(store.get(composer.postDraftWriteFailedAtom)).toBe(true);
    expect(store.get(composer.postDraftRecoveryStatusAtom)).toEqual({
      required: true,
      notice: store.get(tAtom)("compose.draftSaveFailed"),
      legacyAvailable: false,
    });
    store.set(composer.postDraftNoticeAtom, "Specific recovery notice");
    denyWrites(false);
    store.set(auth.actorAtom, actor("bob"));
    expect(draftOf(store, composer)).toEqual(empty);
    expect(store.get(composer.postDraftRecoveryStatusAtom)).toEqual({
      required: false,
      notice: null,
      legacyAvailable: false,
    });
    store.set(auth.actorAtom, actor("alice"));
    expect(draftOf(store, composer)).toEqual(aliceDraft);
    expect(store.get(composer.postDraftWriteFailedAtom)).toBe(true);
    expect(store.get(composer.postDraftRecoveryStatusAtom)).toEqual({
      required: true,
      notice: "Specific recovery notice",
      legacyAvailable: false,
    });
  });
});

test("an unbound composer cannot save, clear or export another actor's draft", async () => {
  await withDrafts(({ values, auth, composer, mount }) => {
    const store = mount("alice");
    writeDraft(store, composer);
    const originalBytes = [...values];
    store.set(auth.actorAtom, null);
    store.set(composer.postContentAtom, "unbound text");
    expect(draftOf(store, composer)).toEqual(empty);
    expect(store.get(composer.postDraftWriteFailedAtom)).toBe(true);
    expect(store.set(composer.exportLegacyPostDraftAtom)).toBeNull();
    expect([...values]).toEqual(originalBytes);
  });
});

test("changing the API origin without a new observed owner fails closed before POST", async () => {
  await withDrafts(async ({ values, composer, mount, plugin, requests }) => {
    const store = mount("alice");
    writeDraft(store, composer);
    const originalBytes = [...values];
    plugin.registerYurucommuFrontendPlugin({
      apiVersion: 1,
      name: "synthetic-origin-change",
      createApiTransport: () => ({
        credentials: "include",
        resolveUrl: (path) => "https://another.example.test" + path,
        getAuthHeaders: () => ({}),
      }),
    });
    expect(await store.set(composer.createPostAtom, aliceDraft)).toBe(false);
    expect(requests).toEqual([]);
    expect(store.get(composer.postSubmitErrorAtom)).toContain(
      "connection changed",
    );
    expect([...values]).toEqual(originalBytes);
  });
});
