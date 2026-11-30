import { expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
import { postDraftNamespace } from "./post-draft.ts";
import { showPostModalAtom } from "./shell.ts";
import type { Actor, Post } from "../types/index.ts";
import type { UploadedMedia } from "../lib/staged-media.ts";

const namespace = postDraftNamespace({
  origin: "https://example.test",
  actorApId: "https://example.test/ap/users/alice",
  instanceId: null,
  hostedUserId: null,
});
const DRAFT_KEYS = {
  content: `${namespace}.content`,
  summary: `${namespace}.summary`,
  visibility: `${namespace}.visibility`,
} as const;
const json = (value: unknown): string => JSON.stringify(value) as string;

class TestStorage implements Storage {
  readonly values = new Map<string, string>();
  writeAttempts = 0;
  failOnWriteAttempt: number | null = null;
  denyReads = false;
  denyOutcomeWrites = false;
  denyOutcomeReads = false;

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    if (this.denyReads || (this.denyOutcomeReads && key.endsWith(".outcome")))
      throw new Error("storage read denied");
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    if (key.endsWith(".outcome") && this.denyOutcomeWrites)
      throw new Error("outcome write denied");
    // Existing oracles target draft-field writes and partial three-field clears.
    // The separate metadata journal has its own failure/ownership regressions.
    const draftWrite = !key.endsWith(".outcome");
    if (draftWrite) this.writeAttempts += 1;
    if (draftWrite && this.writeAttempts === this.failOnWriteAttempt) {
      throw new Error("storage write denied");
    }
    this.values.set(key, value);
  }

  draftBytes(): Record<string, string> {
    return Object.fromEntries(
      [...this.values].filter(([key]) => !key.endsWith(".outcome")),
    );
  }
}

type Draft = {
  content: string;
  summary: string;
  visibility: "public" | "unlisted" | "followers" | "direct";
};
const jsonForDraft = (draft: Draft): Record<string, string> => ({
  [DRAFT_KEYS.content]: json(draft.content),
  [DRAFT_KEYS.summary]: json(draft.summary),
  [DRAFT_KEYS.visibility]: json(draft.visibility),
});

function putRawDraft(storage: TestStorage, draft: Draft): void {
  for (const [key, value] of Object.entries(jsonForDraft(draft)))
    storage.values.set(key, value);
}

function actor(): Actor {
  return {
    ap_id: "https://example.test/ap/users/alice",
    username: "alice@example.test",
    preferred_username: "alice",
    name: "Alice",
    summary: null,
    icon_url: null,
    header_url: null,
    follower_count: 0,
    following_count: 0,
    post_count: 0,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

function postResponse(
  postId: string,
  authorApId: string,
  content: string,
  attachments: Post["attachments"] = [],
): Response {
  const post: Post = {
    ap_id: `https://example.test/ap/objects/${postId}`,
    type: "Note",
    author: { ...actor(), ap_id: authorApId },
    content,
    summary: null,
    attachments,
    in_reply_to: null,
    visibility: "public",
    community_ap_id: null,
    like_count: 0,
    reply_count: 0,
    announce_count: 0,
    published: "2026-10-02T00:00:00.000Z",
    edited_at: null,
    liked: false,
    bookmarked: false,
    reposted: false,
  };
  return new Response(JSON.stringify({ post }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type HarnessModules = {
  composer: typeof import("./post-composer.ts");
  auth: typeof import("./auth.ts");
  plugin: typeof import("../lib/plugin.ts");
};

async function withCreatePostHarness(
  run: (harness: {
    storage: TestStorage;
    modules: HarnessModules;
    store: ReturnType<typeof createStore>;
    requestBodies: Record<string, unknown>[];
    setResponder: (
      responder: (body: Record<string, unknown>) => Promise<Response>,
    ) => void;
  }) => Promise<void>,
): Promise<void> {
  const keys = ["localStorage", "navigator", "fetch", "location"] as const;
  const descriptors = new Map(
    keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const storage = new TestStorage();
  const requestBodies: Record<string, unknown>[] = [];
  let responder: ((body: Record<string, unknown>) => Promise<Response>) | null =
    null;

  let plugin: HarnessModules["plugin"] | null = null;
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      enumerable: descriptors.get("localStorage")?.enumerable ?? true,
      writable: true,
      value: storage,
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      enumerable: descriptors.get("navigator")?.enumerable ?? true,
      writable: true,
      value: { language: "en-US" },
    });
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: new URL("https://example.test/"),
    });
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      enumerable: descriptors.get("fetch")?.enumerable ?? true,
      writable: true,
      value: ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/api/posts"))
          throw new Error(`Unexpected test request: ${url}`);
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : {};
        requestBodies.push(body);
        if (!responder) throw new Error("Post responder was not configured");
        return responder(body);
      }) as typeof fetch,
    });

    plugin = await import("../lib/plugin.ts");
    plugin.clearYurucommuFrontendPlugin();
    const [composer, auth] = await Promise.all([
      import("./post-composer.ts"),
      import("./auth.ts"),
    ]);
    await run({
      storage,
      modules: { composer, auth, plugin },
      store: createStore(),
      requestBodies,
      setResponder: (value) => {
        responder = value;
      },
    });
  } finally {
    plugin?.clearYurucommuFrontendPlugin();
    for (const key of keys) {
      const descriptor = descriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

function stageDraft(
  store: ReturnType<typeof createStore>,
  composer: HarnessModules["composer"],
  auth: HarnessModules["auth"],
  draft: Draft,
  media: UploadedMedia[],
): void {
  store.set(auth.actorAtom, actor());
  store.set(composer.postContentAtom, draft.content);
  store.set(composer.postSummaryAtom, draft.summary);
  store.set(composer.postVisibilityAtom, draft.visibility);
  store.set(composer.uploadedMediaAtom, media);
  store.set(showPostModalAtom, true);
}

test("a fresh store retains the warning after a post response is lost", async () => {
  await withCreatePostHarness(async ({ modules, store, setResponder }) => {
    const { composer, auth } = modules;
    const draft: Draft = {
      content: "uncertain across reload",
      summary: "CW",
      visibility: "followers",
    };
    stageDraft(store, composer, auth, draft, []);
    setResponder(async () => {
      throw new TypeError("response lost");
    });
    expect(await store.set(composer.createPostAtom, draft)).toBe(false);
    const reloaded = createStore();
    reloaded.set(auth.actorAtom, actor());
    const unmount = [
      composer.postContentAtom,
      composer.postSummaryAtom,
      composer.postVisibilityAtom,
      composer.postSubmitErrorAtom,
    ].map((a) => reloaded.sub(a, () => {}));
    try {
      const { tAtom } = await import("../i18n/state.ts");
      expect(reloaded.get(composer.postContentAtom)).toBe(draft.content);
      expect(reloaded.get(composer.postSummaryAtom)).toBe(draft.summary);
      expect(reloaded.get(composer.postVisibilityAtom)).toBe(draft.visibility);
      expect(reloaded.get(composer.postSubmitErrorAtom)).toBe(
        reloaded.get(tAtom)("feedback.postUnconfirmed"),
      );
      reloaded.set(showPostModalAtom, true);
      reloaded.set(composer.closePostModalAtom);
      expect(reloaded.get(composer.postSubmitErrorAtom)).toBeNull();
      expect(reloaded.get(composer.postContentAtom)).toBe("");
    } finally {
      unmount.forEach((stop) => stop());
    }
  });
});

test("reload during dispatch retains caution without reviving an active request", async () => {
  await withCreatePostHarness(
    async ({ modules, store, setResponder, requestBodies }) => {
      const { composer, auth } = modules;
      const draft: Draft = {
        content: "pending across reload",
        summary: "",
        visibility: "public",
      };
      stageDraft(store, composer, auth, draft, []);
      const response = deferred<Response>();
      setResponder(() => response.promise);
      const attempt = store.set(composer.createPostAtom, draft);
      try {
        expect(requestBodies).toHaveLength(1);
        const reloaded = createStore();
        reloaded.set(auth.actorAtom, actor());
        const { tAtom } = await import("../i18n/state.ts");
        expect(reloaded.get(composer.postingAtom)).toBe(false);
        expect(reloaded.get(composer.postSubmitErrorAtom)).toBe(
          reloaded.get(tAtom)("feedback.postUnconfirmed"),
        );
        expect(requestBodies).toHaveLength(1);
      } finally {
        response.resolve(new Response("unavailable", { status: 503 }));
        await attempt;
      }
    },
  );
});

test("an unavailable outcome journal refuses POST without losing the draft", async () => {
  await withCreatePostHarness(
    async ({
      modules: { composer, auth },
      storage,
      store,
      requestBodies,
      setResponder,
    }) => {
      const draft: Draft = {
        content: "keep when journal fails",
        summary: "private CW",
        visibility: "followers",
      };
      stageDraft(store, composer, auth, draft, []);
      const original = storage.draftBytes();
      storage.denyOutcomeWrites = true;
      setResponder(async () =>
        postResponse("must-not-send", actor().ap_id, draft.content),
      );
      expect(await store.set(composer.createPostAtom, draft)).toBe(false);
      expect(requestBodies).toHaveLength(0);
      expect(storage.draftBytes()).toEqual(original);
      expect(store.get(composer.postSubmitErrorAtom)).not.toBeNull();
      storage.denyOutcomeWrites = false;
      expect(await store.set(composer.createPostAtom, draft)).toBe(true);
      expect(requestBodies).toHaveLength(1);
      expect(storage.values.has(`${namespace}.outcome`)).toBe(false);
    },
  );
});

test("a definite HTTP refusal clears only its intent and reload retains the draft", async () => {
  await withCreatePostHarness(
    async ({ modules: { composer, auth }, storage, store, setResponder }) => {
      const draft: Draft = {
        content: "refused draft",
        summary: "",
        visibility: "public",
      };
      stageDraft(store, composer, auth, draft, []);
      setResponder(
        async () =>
          new Response(JSON.stringify({ error: "refused" }), { status: 403 }),
      );
      expect(await store.set(composer.createPostAtom, draft)).toBe(false);
      expect(storage.values.has(`${namespace}.outcome`)).toBe(false);
      const fresh = createStore();
      fresh.set(auth.actorAtom, actor());
      const unmount = fresh.sub(composer.postContentAtom, () => {});
      try {
        expect(fresh.get(composer.postSubmitErrorAtom)).toBeNull();
        expect(fresh.get(composer.postContentAtom)).toBe(draft.content);
      } finally {
        unmount();
      }
    },
  );
});

test("a restored uncertain warning belongs only to its original owner", async () => {
  await withCreatePostHarness(
    async ({ modules: { composer, auth }, store, setResponder }) => {
      const draft: Draft = {
        content: "owner A uncertain",
        summary: "",
        visibility: "public",
      };
      stageDraft(store, composer, auth, draft, []);
      setResponder(async () => {
        throw new TypeError("lost response");
      });
      await store.set(composer.createPostAtom, draft);
      const fresh = createStore();
      fresh.set(auth.actorAtom, {
        ...actor(),
        ap_id: "https://example.test/ap/users/bob",
      });
      expect(fresh.get(composer.postSubmitErrorAtom)).toBeNull();
      fresh.set(auth.actorAtom, actor());
      const { tAtom } = await import("../i18n/state.ts");
      expect(fresh.get(composer.postSubmitErrorAtom)).toBe(
        fresh.get(tAtom)("feedback.postUnconfirmed"),
      );
    },
  );
});

const sampleMedia: UploadedMedia[] = [
  {
    url: "https://media.example.test/already-uploaded.png",
    r2_key: "posts/already-uploaded.png",
    content_type: "image/png",
    preview: "blob:local-preview",
    name: "already-uploaded.png",
  },
];

test("createPost ACK refreshes a newer raw-only draft and retains staged media", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "submitted body",
        summary: "submitted warning",
        visibility: "followers",
      };
      const newer: Draft = {
        content: "newer other-tab body",
        summary: "newer warning",
        visibility: "unlisted",
      };
      stageDraft(store, composer, auth, submitted, sampleMedia);
      let resolveResponse!: (response: Response) => void;
      const heldResponse = new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
      let requestArrived!: () => void;
      const arrived = new Promise<void>((resolve) => {
        requestArrived = resolve;
      });
      setResponder(async () => {
        requestArrived();
        return heldResponse;
      });

      const writesBeforeAck = storage.writeAttempts;
      const resultPromise = store.set(composer.createPostAtom, submitted);
      await arrived;
      expect(requestBodies).toHaveLength(1);
      expect(requestBodies[0]).toMatchObject({
        content: submitted.content,
        summary: submitted.summary,
        visibility: submitted.visibility,
        attachments: [
          {
            r2_key: sampleMedia[0].r2_key,
            content_type: sampleMedia[0].content_type,
          },
        ],
      });
      putRawDraft(storage, newer);
      const writesAfterRawChange = storage.writeAttempts;
      resolveResponse(
        postResponse(
          "ack-1",
          actor().ap_id,
          submitted.content,
          sampleMedia.map(({ preview: _preview, ...attachment }) => attachment),
        ),
      );

      expect(await resultPromise).toBe(false);
      expect(storage.writeAttempts).toBe(writesAfterRawChange);
      expect(writesAfterRawChange).toBe(writesBeforeAck);
      expect(store.get(composer.postContentAtom)).toBe(newer.content);
      expect(store.get(composer.postSummaryAtom)).toBe(newer.summary);
      expect(store.get(composer.postVisibilityAtom)).toBe(newer.visibility);
      expect(storage.values.get(DRAFT_KEYS.content)).toBe(json(newer.content));
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(store.get(composer.postDraftNoticeAtom)).toBeTruthy();
      expect(store.get(composer.postSubmitErrorAtom)).toBeNull();
      expect(
        store
          .get((await import("./feed-cache.ts")).timelinePostsAtom)
          .map((post) => post.ap_id),
      ).toEqual(["https://example.test/ap/objects/ack-1"]);
    },
  );
});

test("unreadable raw draft after ACK blocks resend and close until explicit recovery", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "known committed body",
        summary: "warning",
        visibility: "direct",
      };
      stageDraft(store, composer, auth, submitted, sampleMedia);
      let resolveResponse!: (response: Response) => void;
      const heldResponse = new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
      let requestArrived!: () => void;
      const arrived = new Promise<void>((resolve) => {
        requestArrived = resolve;
      });
      setResponder(async () => {
        requestArrived();
        return heldResponse;
      });

      const firstSubmit = store.set(composer.createPostAtom, submitted);
      await arrived;
      storage.denyReads = true;
      resolveResponse(
        postResponse("ack-read-failed", actor().ap_id, submitted.content),
      );
      expect(await firstSubmit).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
      const { tAtom } = await import("../i18n/state.ts");
      expect(store.get(composer.postSubmitErrorAtom)).toBe(
        store.get(tAtom)("compose.draftSaveFailed"),
      );

      const writesBeforeBlockedActions = storage.writeAttempts;
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      store.set(composer.closePostModalAtom);
      expect(requestBodies).toHaveLength(1);
      expect(storage.writeAttempts).toBe(writesBeforeBlockedActions);
      expect(store.get(showPostModalAtom)).toBe(true);
      store.set(composer.hideRetainedPostModalAtom);
      expect(store.get(showPostModalAtom)).toBe(false);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
      store.set(showPostModalAtom, true);

      store.set(composer.recoverPostDraftAtom);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      storage.denyReads = false;
      putRawDraft(storage, submitted);
      store.set(composer.recoverPostDraftAtom);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
    },
  );
});

test("partial ACK cleanup keeps draft and media for explicit save recovery", async () => {
  await withCreatePostHarness(
    async ({ storage, modules: { composer, auth }, store, setResponder }) => {
      const submitted: Draft = {
        content: "keep after partial clear",
        summary: "keep warning",
        visibility: "followers",
      };
      stageDraft(store, composer, auth, submitted, sampleMedia);
      let resolveResponse!: (response: Response) => void;
      const heldResponse = new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
      let requestArrived!: () => void;
      const arrived = new Promise<void>((resolve) => {
        requestArrived = resolve;
      });
      setResponder(async () => {
        requestArrived();
        return heldResponse;
      });

      const submission = store.set(composer.createPostAtom, submitted);
      await arrived;
      storage.failOnWriteAttempt = storage.writeAttempts + 2;
      resolveResponse(
        postResponse("ack-partial-clear", actor().ap_id, submitted.content),
      );

      expect(await submission).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(store.get(composer.postDraftWriteFailedAtom)).toBe(true);
      expect(store.get(composer.postSubmitErrorAtom)).toBeNull();
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.postSummaryAtom)).toBe(submitted.summary);
      expect(store.get(composer.postVisibilityAtom)).toBe(submitted.visibility);
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
      expect(storage.values.get(DRAFT_KEYS.content)).toBe(json(""));
      expect(storage.values.get(DRAFT_KEYS.summary)).toBe(
        json(submitted.summary),
      );
      expect(storage.values.get(DRAFT_KEYS.visibility)).toBe(
        json(submitted.visibility),
      );

      store.set(composer.recoverPostDraftAtom);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      const writesBeforeExplicitSave = storage.writeAttempts;
      storage.failOnWriteAttempt = null;
      store.set(composer.saveRecoveryPostDraftAtom);
      expect(storage.writeAttempts).toBe(writesBeforeExplicitSave + 1);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(store.get(composer.postDraftWriteFailedAtom)).toBe(false);
      expect(storage.draftBytes()).toEqual(jsonForDraft(submitted));
      expect(store.get(composer.uploadedMediaAtom)).toEqual(sampleMedia);
    },
  );
});

test("closing an acknowledged composer does not overwrite a newer draft", async () => {
  await withCreatePostHarness(
    async ({ storage, modules: { composer, auth }, store, setResponder }) => {
      const submitted: Draft = {
        content: "submitted",
        summary: "submitted cw",
        visibility: "unlisted",
      };
      const newer: Draft = {
        content: "new draft after ACK",
        summary: "new cw",
        visibility: "direct",
      };
      stageDraft(store, composer, auth, submitted, []);
      setResponder(async () =>
        postResponse("ack-close", actor().ap_id, submitted.content),
      );

      expect(await store.set(composer.createPostAtom, submitted)).toBe(true);
      expect(store.get(showPostModalAtom)).toBe(true);
      store.set(composer.postContentAtom, newer.content);
      store.set(composer.postSummaryAtom, newer.summary);
      store.set(composer.postVisibilityAtom, newer.visibility);
      const rawBeforeClose = storage.draftBytes();
      const writesBeforeClose = storage.writeAttempts;

      store.set(composer.closeSubmittedPostModalAtom);

      expect(store.get(showPostModalAtom)).toBe(false);
      expect(storage.writeAttempts).toBe(writesBeforeClose);
      expect(storage.draftBytes()).toEqual(rawBeforeClose);
      expect(storage.draftBytes()).toEqual(jsonForDraft(newer));
    },
  );
});

test("a retired A ACK cannot clear B storage or release B's in-flight post", async () => {
  await withCreatePostHarness(
    async ({ storage, modules: { composer, auth }, store, setResponder }) => {
      const a: Draft = {
        content: "A submitted draft",
        summary: "A warning",
        visibility: "followers",
      };
      const b: Draft = {
        content: "B submitted draft",
        summary: "B warning",
        visibility: "direct",
      };
      const ackA = deferred<Response>();
      const ackB = deferred<Response>();
      const arrivedA = deferred<void>();
      const arrivedB = deferred<void>();
      setResponder(async (body) => {
        if (body.content === a.content) {
          arrivedA.resolve();
          return ackA.promise;
        }
        arrivedB.resolve();
        return ackB.promise;
      });
      stageDraft(store, composer, auth, a, []);
      const aBytes = storage.draftBytes();
      const sendingA = store.set(composer.createPostAtom, a);
      await arrivedA.promise;
      expect(store.get(composer.postingAtom)).toBe(true);
      expect(store.get(composer.canEditPostDraftAtom)).toBe(false);
      const bob = {
        ...actor(),
        ap_id: "https://example.test/ap/users/bob",
        username: "bob@example.test",
      };
      store.set(auth.actorAtom, bob);
      expect(store.get(composer.postContentAtom)).toBe("");
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(store.get(composer.canEditPostDraftAtom)).toBe(true);
      store.set(composer.postContentAtom, b.content);
      store.set(composer.postSummaryAtom, b.summary);
      store.set(composer.postVisibilityAtom, b.visibility);
      const beforeAck = storage.draftBytes();
      const sendingB = store.set(composer.createPostAtom, b);
      await arrivedB.promise;
      const bOutcomeKey = `${postDraftNamespace({ origin: "https://example.test", actorApId: bob.ap_id, instanceId: null, hostedUserId: null })}.outcome`;
      const bOutcomeBytes = storage.values.get(bOutcomeKey);
      expect(bOutcomeBytes).toBeDefined();
      ackA.resolve(postResponse("retired-a", actor().ap_id, a.content));
      expect(await sendingA).toBe(false);
      expect(store.get(composer.postingAtom)).toBe(true);
      expect(store.get(composer.postContentAtom)).toBe(b.content);
      expect(store.get(composer.postSummaryAtom)).toBe(b.summary);
      expect(store.get(composer.postVisibilityAtom)).toBe(b.visibility);
      expect(store.get(composer.postSubmitErrorAtom)).toBeNull();
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(storage.draftBytes()).toEqual(beforeAck);
      expect(storage.values.get(bOutcomeKey)).toBe(bOutcomeBytes);
      ackB.resolve(postResponse("current-b", bob.ap_id, b.content));
      expect(await sendingB).toBe(true);
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postContentAtom)).toBe("");
      for (const [key, value] of Object.entries(aBytes))
        expect(storage.values.get(key)).toBe(value);
    },
  );
});

test("A to B to A retires the first A ACK even when all draft bytes match", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "A before identity round trip",
        summary: "original warning",
        visibility: "followers",
      };
      const ack = deferred<Response>();
      const arrived = deferred<void>();
      setResponder(async () => {
        arrived.resolve();
        return ack.promise;
      });
      stageDraft(store, composer, auth, submitted, []);
      const originalBytes = storage.draftBytes();
      const sending = store.set(composer.createPostAtom, submitted);
      await arrived.promise;
      store.set(auth.actorAtom, {
        ...actor(),
        ap_id: "https://example.test/ap/users/bob",
      });
      store.set(auth.actorAtom, actor());
      expect(store.get(composer.postingAtom)).toBe(true);
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(requestBodies).toHaveLength(1);
      ack.resolve(
        postResponse("before-round-trip", actor().ap_id, submitted.content),
      );
      expect(await sending).toBe(false);
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(requestBodies).toHaveLength(1);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.postSummaryAtom)).toBe(submitted.summary);
      expect(store.get(composer.postVisibilityAtom)).toBe(submitted.visibility);
      expect(storage.draftBytes()).toEqual(originalBytes);
    },
  );
});

test("returning to A preserves its acknowledged-but-unrecovered draft guard", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "A ACK requires review",
        summary: "A saved warning",
        visibility: "followers",
      };
      stageDraft(store, composer, auth, submitted, []);
      const originalBytes = storage.draftBytes();
      setResponder(async () => {
        storage.denyReads = true;
        return postResponse(
          "a-needs-recovery",
          actor().ap_id,
          submitted.content,
        );
      });
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(store.get(composer.postDraftWriteFailedAtom)).toBe(false);
      expect(store.get(composer.canEditPostDraftAtom)).toBe(false);
      store.set(auth.actorAtom, {
        ...actor(),
        ap_id: "https://example.test/ap/users/bob",
      });
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      store.set(auth.actorAtom, actor());
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(requestBodies).toHaveLength(1);
      expect(storage.draftBytes()).toEqual(originalBytes);
      storage.denyReads = false;
      store.set(composer.recoverPostDraftAtom);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(store.get(composer.canEditPostDraftAtom)).toBe(true);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(storage.draftBytes()).toEqual(originalBytes);
    },
  );
});

test("a retired unconfirmed request keeps A blocked until explicit recovery", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "A unknown transport outcome",
        summary: "private warning",
        visibility: "followers",
      };
      const response = deferred<Response>();
      const arrived = deferred<void>();
      stageDraft(store, composer, auth, submitted, []);
      const originalBytes = storage.draftBytes();
      setResponder(async () => {
        arrived.resolve();
        return response.promise;
      });
      const sending = store.set(composer.createPostAtom, submitted);
      await arrived.promise;
      store.set(auth.actorAtom, {
        ...actor(),
        ap_id: "https://example.test/ap/users/bob",
      });
      response.resolve(
        new Response("Unknown upstream outcome", { status: 500 }),
      );
      expect(await sending).toBe(false);
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      store.set(auth.actorAtom, actor());
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(true);
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(requestBodies).toHaveLength(1);
      expect(storage.draftBytes()).toEqual(originalBytes);
      store.set(composer.recoverPostDraftAtom);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
    },
  );
});

test("a current unconfirmed post keeps its draft and allows explicit close and discard", async () => {
  await withCreatePostHarness(
    async ({
      storage,
      modules: { composer, auth },
      store,
      requestBodies,
      setResponder,
    }) => {
      const submitted: Draft = {
        content: "current lost acknowledgement",
        summary: "retain until explicit discard",
        visibility: "followers",
      };
      stageDraft(store, composer, auth, submitted, []);
      const originalBytes = storage.draftBytes();
      setResponder(
        async () => new Response("Lost acknowledgement", { status: 500 }),
      );
      expect(await store.set(composer.createPostAtom, submitted)).toBe(false);
      expect(requestBodies).toHaveLength(1);
      expect(store.get(composer.postContentAtom)).toBe(submitted.content);
      expect(store.get(composer.postSubmitErrorAtom)).not.toBeNull();
      expect(store.get(composer.postingAtom)).toBe(false);
      expect(store.get(composer.postDraftRecoveryNeededAtom)).toBe(false);
      expect(storage.draftBytes()).toEqual(originalBytes);
      store.set(composer.closePostModalAtom);
      expect(store.get(showPostModalAtom)).toBe(false);
      expect(store.get(composer.postContentAtom)).toBe("");
      expect(requestBodies).toHaveLength(1);
    },
  );
});

test("a rejected manual retry retains the earlier uncertain result across reload", async () => {
  await withCreatePostHarness(
    async ({
      modules: { composer, auth },
      store,
      setResponder,
      requestBodies,
    }) => {
      const draft: Draft = {
        content: "first outcome still uncertain",
        summary: "CW",
        visibility: "followers",
      };
      stageDraft(store, composer, auth, draft, []);
      setResponder(async () => {
        throw new TypeError("first response lost");
      });
      expect(await store.set(composer.createPostAtom, draft)).toBe(false);
      setResponder(
        async () =>
          new Response(JSON.stringify({ error: "retry refused" }), {
            status: 403,
          }),
      );
      expect(await store.set(composer.createPostAtom, draft)).toBe(false);
      expect(requestBodies).toHaveLength(2);
      const { tAtom } = await import("../i18n/state.ts");
      expect(store.get(composer.postDraftNoticeAtom)).toBe(
        store.get(tAtom)("feedback.postUnconfirmed"),
      );
      const fresh = createStore();
      fresh.set(auth.actorAtom, actor());
      const unmount = fresh.sub(composer.postContentAtom, () => {});
      try {
        expect(fresh.get(composer.postContentAtom)).toBe(draft.content);
        expect(fresh.get(composer.postSubmitErrorAtom)).toBe(
          fresh.get(tAtom)("feedback.postUnconfirmed"),
        );
      } finally {
        unmount();
      }
    },
  );
});

test("a rejected next post cannot erase the earlier confirmed retained-draft notice", async () => {
  await withCreatePostHarness(
    async ({
      modules: { composer, auth },
      store,
      setResponder,
      requestBodies,
    }) => {
      const draft: Draft = {
        content: "first acknowledged post",
        summary: "",
        visibility: "public",
      };
      stageDraft(store, composer, auth, draft, []);
      const ack = deferred<Response>();
      setResponder(() => ack.promise);
      const first = store.set(composer.createPostAtom, draft);
      const newer = { ...draft, content: "newer draft after first submission" };
      store.set(composer.postContentAtom, newer.content);
      ack.resolve(
        postResponse("first-confirmed", actor().ap_id, draft.content),
      );
      expect(await first).toBe(false);
      setResponder(
        async () =>
          new Response(JSON.stringify({ error: "next post refused" }), {
            status: 403,
          }),
      );
      expect(await store.set(composer.createPostAtom, newer)).toBe(false);
      expect(requestBodies).toHaveLength(2);
      const fresh = createStore();
      fresh.set(auth.actorAtom, actor());
      const unmount = fresh.sub(composer.postContentAtom, () => {});
      try {
        const { tAtom } = await import("../i18n/state.ts");
        expect(fresh.get(composer.postContentAtom)).toBe(newer.content);
        expect(fresh.get(composer.postSubmitErrorAtom)).toBeNull();
        expect(fresh.get(composer.postDraftNoticeAtom)).toBe(
          fresh.get(tAtom)("feedback.postDraftKept"),
        );
      } finally {
        unmount();
      }
    },
  );
});

test("a successful retry retaining a newer draft shows both its receipt and prior caution", async () => {
  await withCreatePostHarness(
    async ({
      modules: { composer, auth },
      store,
      storage,
      setResponder,
      requestBodies,
    }) => {
      const draft: Draft = {
        content: "earlier uncertain post",
        summary: "",
        visibility: "public",
      };
      stageDraft(store, composer, auth, draft, []);
      setResponder(async () => {
        throw new TypeError("lost first response");
      });
      expect(await store.set(composer.createPostAtom, draft)).toBe(false);
      const ack = deferred<Response>();
      setResponder(() => ack.promise);
      const retry = store.set(composer.createPostAtom, draft);
      const newer = {
        ...draft,
        content: "a newer edit made while retry was pending",
      };
      putRawDraft(storage, newer);
      ack.resolve(postResponse("accepted-retry", actor().ap_id, draft.content));
      expect(await retry).toBe(false);
      const { tAtom } = await import("../i18n/state.ts");
      expect(store.get(composer.postContentAtom)).toBe(newer.content);
      expect(store.get(composer.postDraftNoticeAtom)).toBe(
        store.get(tAtom)("feedback.postDraftKept"),
      );
      expect(store.get(composer.postSubmitErrorAtom)).toBe(
        store.get(tAtom)("feedback.postUnconfirmed"),
      );
      expect(requestBodies).toHaveLength(2);
    },
  );
});

for (const fault of ["unreadable", "corrupt"] as const) {
  test(`outcome fault after retained receipt stays visible: ${fault}`, async () => {
    await withCreatePostHarness(
      async ({
        modules: { composer, auth },
        store,
        storage,
        setResponder,
        requestBodies,
      }) => {
        const draft: Draft = {
          content: "first result still uncertain",
          summary: "",
          visibility: "public",
        };
        stageDraft(store, composer, auth, draft, []);
        const stop = store.sub(composer.postSubmitErrorAtom, () => {});
        try {
          setResponder(async () => {
            throw new TypeError("lost first response");
          });
          await store.set(composer.createPostAtom, draft);
          const ack = deferred<Response>();
          setResponder(() => ack.promise);
          const retry = store.set(composer.createPostAtom, draft);
          const newer = { ...draft, content: "retained new composition" };
          putRawDraft(storage, newer);
          ack.resolve(
            postResponse("known-second-post", actor().ap_id, draft.content),
          );
          expect(await retry).toBe(false);
          const { tAtom } = await import("../i18n/state.ts");
          expect(store.get(composer.postSubmitErrorAtom)).toBe(
            store.get(tAtom)("feedback.postUnconfirmed"),
          );
          store.set(auth.actorAtom, {
            ...actor(),
            ap_id: "https://example.test/ap/users/bob",
          });
          if (fault === "unreadable") storage.denyOutcomeReads = true;
          else storage.values.set(`${namespace}.outcome`, "{broken");
          store.set(auth.actorAtom, actor());
          expect(store.get(composer.postDraftNoticeAtom)).toBe(
            store.get(tAtom)("feedback.postDraftKept"),
          );
          expect(store.get(composer.postSubmitErrorAtom)).toBe(
            store.get(tAtom)(
              fault === "unreadable"
                ? "compose.draftSaveFailed"
                : "feedback.postUnconfirmed",
            ),
          );
          expect(store.get(composer.postContentAtom)).toBe(newer.content);
          expect(requestBodies).toHaveLength(2);
          expect(await store.set(composer.createPostAtom, newer)).toBe(false);
          expect(requestBodies).toHaveLength(2);
        } finally {
          stop();
        }
      },
    );
  });
}

for (const fault of ["unreadable", "corrupt"] as const) {
  test(`outcome fault also accompanies a newer rejection: ${fault}`, async () => {
    await withCreatePostHarness(
      async ({
        modules: { composer, auth },
        store,
        storage,
        setResponder,
        requestBodies,
      }) => {
        const draft: Draft = {
          content: "keep earlier unknown alongside rejection",
          summary: "",
          visibility: "public",
        };
        stageDraft(store, composer, auth, draft, []);
        const stop = store.sub(composer.postSubmitErrorAtom, () => {});
        try {
          setResponder(async () => {
            throw new TypeError("lost first reply");
          });
          await store.set(composer.createPostAtom, draft);
          setResponder(
            async () =>
              new Response(JSON.stringify({ error: "retry refused" }), {
                status: 403,
              }),
          );
          await store.set(composer.createPostAtom, draft);
          const { tAtom } = await import("../i18n/state.ts");
          expect(store.get(composer.postSubmitErrorAtom)).toBe(
            store.get(tAtom)("feedback.postFailed"),
          );
          store.set(auth.actorAtom, {
            ...actor(),
            ap_id: "https://example.test/ap/users/bob",
          });
          if (fault === "unreadable") storage.denyOutcomeReads = true;
          else storage.values.set(`${namespace}.outcome`, "{broken");
          store.set(auth.actorAtom, actor());
          expect(store.get(composer.postSubmitErrorAtom)).toBe(
            store.get(tAtom)("feedback.postFailed"),
          );
          expect(store.get(composer.postDraftNoticeAtom)).toBe(
            store.get(tAtom)(
              fault === "unreadable"
                ? "compose.draftSaveFailed"
                : "feedback.postUnconfirmed",
            ),
          );
          expect(requestBodies).toHaveLength(2);
          expect(await store.set(composer.createPostAtom, draft)).toBe(false);
          expect(requestBodies).toHaveLength(2);
        } finally {
          stop();
        }
      },
    );
  });
}
