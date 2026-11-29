import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  CANONICAL_ORIGIN_KV_KEY,
  PublicOriginError,
  resetObservedPublicOrigin,
  wrapRuntimeMessageBatch,
} from "@takosjp/yurucommu-core/server";

import {
  createEntrySource,
  resolveWorkerEntryProfile,
} from "./build-yurucommu-worker.ts";

const generatedEntry = createEntrySource({});
const runtimeSource = await readFile(
  new URL("./yurucommu-worker-entry.ts", import.meta.url),
  "utf8",
);

const wranglerConfig = await readFile(
  new URL("../wrangler.jsonc", import.meta.url),
  "utf8",
);

const moduleSource = await readFile(
  new URL("../main.tf", import.meta.url),
  "utf8",
);
const takoformModuleSource = await readFile(
  new URL("../deploy/takoform/main.tf", import.meta.url),
  "utf8",
);

describe("generated worker entry", () => {
  test("keeps the default entry on the published non-Actor contract", () => {
    expect(runtimeSource).toContain('from "@takosjp/yurucommu-core/server";');
    expect(generatedEntry).toContain("createYurucommuWorkerEntry(");
    expect(generatedEntry).not.toContain("RealtimeStreamActor");
    expect(generatedEntry).not.toContain("CallSignalingActor");
    expect(generatedEntry).not.toContain('Pick<Env, "REALTIME_STREAM"');
    expect(generatedEntry).not.toContain("async fetch(");
    expect(generatedEntry).not.toContain("async queue(");
    expect(generatedEntry).not.toContain("async scheduled(");
  });

  test("Actor exports and namespace bindings require the explicit candidate profile", () => {
    const candidateSource = createEntrySource({}, "actor-candidate");

    expect(candidateSource).toContain(
      'Pick<Env, "REALTIME_STREAM" | "CALL_SIGNALING">',
    );
    expect(candidateSource).toContain(
      '  CallSignalingActor,\n  RealtimeStreamActor,\n} from "@takosjp/yurucommu-core/server";',
    );
    expect(candidateSource).toContain("separate source-only");
    expect(candidateSource).toContain("CALL_DISPATCHER service is configured");
    expect(candidateSource).not.toContain("needs Core's");
    expect(candidateSource).not.toContain("Drizzle Database");
    expect(candidateSource).not.toContain("createCallDispatcherForCalls({");
  });

  test("normal build rejects ambient Actor profile", () => {
    expect(resolveWorkerEntryProfile(undefined)).toBe("default");
    expect(resolveWorkerEntryProfile("default")).toBe("default");
    expect(() => resolveWorkerEntryProfile("actor-candidate")).toThrow(
      "use bun run build:actor-opentofu-candidate",
    );
    expect(() => resolveWorkerEntryProfile("actor")).toThrow(
      "Unsupported YURUCOMM_WORKER_ENTRY_PROFILE: actor",
    );
  });

  // The cron trigger fires whatever the deployed module exports. This entry
  // builds its own default object rather than re-exporting the core one, so a
  // missing scheduled() here means the retention sweep never runs anywhere.
  test("exports a scheduled handler that forwards to the core retention sweep", () => {
    expect(runtimeSource).toContain("async scheduled(");
    expect(runtimeSource).toContain("runYurucommuRetention");
    expect(runtimeSource).toContain(
      "await runYurucommuRetention(runtimeEnv as Env)",
    );
  });

  // The origin every actor id, delivery signature, and `.well-known` document
  // is built from is ONE rule, and it belongs to the package that mints those
  // ids. This entry used to carry a second copy that also inferred an origin on
  // the cloudflare lane — a Worker there answers on workers.dev and on every
  // custom domain the account holds, so that copy let the first hostname to
  // arrive name the instance for good.
  test("owns no public-origin rule of its own", () => {
    expect(runtimeSource).not.toContain("__yurucommu/runtime/canonical-origin");
    expect(runtimeSource).not.toContain("CANONICAL_ORIGIN_KV_KEY");
    expect(runtimeSource).not.toContain("withRequestAppUrl");
    expect(runtimeSource).not.toContain("withRequiredQueueAppUrl");
    expect(runtimeSource).not.toContain("function canonicalPublicOrigin");
    expect(runtimeSource).not.toContain("worker_endpoint");
  });

  // The request path calls nothing: `createYurucommuBackendApp` registers the
  // core's public-origin middleware ahead of every route, including /readyz and
  // the discovery documents. A call here would run after it and could only
  // disagree with it.
  test("delegates the request path to the core's middleware and the queue path to its background helper", () => {
    expect(runtimeSource).toContain("prepareYurucommuDeliveryEnv");
    const queueHandler = runtimeSource.slice(
      runtimeSource.indexOf("  async queue("),
      runtimeSource.indexOf("  async scheduled("),
    );
    expect(queueHandler).toContain(
      "const bindings = wrapYurucommuWorkerBindings(env);",
    );
    expect(queueHandler).toMatch(
      /await prepareYurucommuDeliveryEnv\(\s*queueBatch,\s*bindings,\s*\)/,
    );
    expect(runtimeSource).not.toContain("establishRequestPublicOrigin");
    const fetchHandler = runtimeSource
      .slice(
        runtimeSource.indexOf("  return {"),
        runtimeSource.indexOf("  async queue("),
      )
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    expect(fetchHandler).toContain("wrapYurucommuWorkerBindings(env)");
    expect(fetchHandler).not.toContain("APP_URL");
    // Two awaits: the opt-in bundled-schema gate, which reads no origin, and
    // the app itself. Anything else here would be a second origin rule running
    // after the core's middleware had already decided.
    expect(fetchHandler.match(/await /g)).toHaveLength(2);
    expect(fetchHandler).toContain("await schemaReady;");
    expect(fetchHandler).toContain("await backendApp.fetch(");
  });

  // The lane names the BINDING SHAPE the host projects, and the entry has to
  // apply that one declaration to both halves of a queue event: the bindings
  // and the batch. Wrapping only the bindings would hand a facade batch
  // (acknowledgeAll) to code that calls ackAll.
  test("resolves the declared lane once and adapts both bindings and batch with it", () => {
    expect(runtimeSource).toContain("resolveYurucommuRuntimeLane");
    expect(runtimeSource).toContain(
      "const lane = resolveYurucommuRuntimeLane(env);",
    );
    expect(runtimeSource).toContain(
      "wrapRuntimeMessageBatch<DeliveryMessage>(batch, lane)",
    );
    expect(runtimeSource).toContain(
      "return handleYurucommuQueueBatch(queueBatch, runtimeEnv as Env)",
    );
    // fetch, queue, and scheduled all compose through the same call.
    expect(
      runtimeSource.match(/wrapYurucommuWorkerBindings\(env\)/g),
    ).toHaveLength(3);
    // Retired composition: an external S3 seam and a lane value the core
    // refuses outright.
    expect(runtimeSource).not.toContain("adaptSealedS3ObjectStore");
    expect(runtimeSource).not.toContain("takoform-v1");
  });

  test("uses only stable native event handlers in the Provider lane", () => {
    expect(runtimeSource).toContain("handleYurucommuQueueBatch");
    expect(runtimeSource).not.toContain(
      "handleTakosumiBackgroundEventInvocation",
    );
    expect(runtimeSource).not.toContain("background-events");
    expect(runtimeSource).not.toContain("TAKOSUMI_MANAGED_RUNTIME");
  });

  test("built Worker keeps namespace-compatible OIDC owner pin matching", async () => {
    const buildWorker = (nodeEnv?: string) => {
      const env = { ...process.env };
      if (nodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = nodeEnv;
      const build = Bun.spawnSync([process.execPath, "run", "build:worker"], {
        cwd: new URL("../", import.meta.url).pathname,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      if (build.exitCode !== 0) {
        throw new Error(
          `build:worker failed:\n${build.stderr.toString() || build.stdout.toString()}`,
        );
      }
    };

    // One exact build is enough to prove this source survives bundling.
    // Building twice made this test race its 20s deadline on shared CI runners;
    // release-byte identity belongs to the separate release guard/smoke lane.
    buildWorker("test");
    const workerSource = await readFile(
      new URL("../dist/yurucommu-worker.js", import.meta.url),
      "utf8",
    );
    expect(workerSource).toContain(
      "function configuredSubjectMatches(configuredSubject, providerUserId)",
    );
    expect(workerSource).toContain(
      "configuredSubject === providerUserId.slice(namespaceSeparator + 1)",
    );
    expect(workerSource).not.toContain("providerUserId !== ownerSub");
  }, 20_000);
});

describe("D1 migration ledger", () => {
  // Two ledgers over one non-idempotent migration set means the second runner
  // sees zero applied rows on an already-migrated database and replays 0001..
  // from the top, re-running table rebuilds against populated tables.
  // wrangler's default table is `d1_migrations`; the engine's own runners
  // (scripts/apply-takosumi-migrations.ts, src/backend/server.ts) use
  // `yurucommu_migrations`, so wrangler has to be pointed at the same one.
  test("wrangler shares the engine's ledger table", () => {
    expect(wranglerConfig).toContain(
      '"migrations_table": "yurucommu_migrations"',
    );
  });
});

describe("retention cron surface", () => {
  test("wrangler config schedules the sweep", () => {
    expect(wranglerConfig).toContain('"crons"');
  });

  // The Capsule path has no wrangler.jsonc, so the trigger must also exist as a
  // resource or an OpenTofu install silently never sweeps.
  test("the Capsule module schedules the sweep", () => {
    expect(takoformModuleSource).toContain(
      'resource "takoform_worker_cron_trigger" "retention"',
    );
  });
});

describe("managed bootstrap authentication", () => {
  test("fails closed instead of generating an undisclosed login credential", () => {
    expect(moduleSource).not.toContain(
      'resource "random_id" "bootstrap_auth_token"',
    );
    expect(moduleSource).toContain(
      'local.provided_auth_password_hash != "" || local.has_takosumi_accounts_oidc',
    );
  });
});

describe("product browser media policy", () => {
  test("allows the QR camera without granting an unused microphone", () => {
    expect(runtimeSource).toContain("camera: true, microphone: false");
    expect(runtimeSource).toContain(
      '"camera=(self), microphone=(), geolocation=()"',
    );
  });
});

// A queue event arrives in one of two shapes, and the delivery preflight
// reads `batch.queue` off the WRAPPED batch. These prove that field survives
// both wrappers identically, which is what makes that read lane-independent.
describe("queue batch wrapping per lane", () => {
  function cloudflareBatch(queue: string, settled: string[]) {
    return {
      queue,
      messages: [
        {
          id: "m1",
          timestamp: new Date("2026-09-01T00:00:00.000Z"),
          attempts: 1,
          body: { type: "deliver_endpoint" },
          ack: () => settled.push("ack:m1"),
          retry: () => settled.push("retry:m1"),
        },
      ],
      ackAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  function facadeBatch(queue: string, settled: string[]) {
    return {
      batchId: "b1",
      queue,
      messages: [
        {
          id: "m1",
          timestampMillis: Date.parse("2026-09-01T00:00:00.000Z"),
          attempts: 1,
          // The facade carries bodies as bytes; the producer's JSON encoding is
          // what the consumer side undoes.
          body: {
            encoding: "base64",
            data: btoa(JSON.stringify({ type: "deliver_endpoint" })),
          },
          acknowledge: () => settled.push("ack:m1"),
          retry: () => settled.push("retry:m1"),
        },
      ],
      acknowledgeAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  test("carries the queue identity and settles through Cloudflare's batch", () => {
    const settled: string[] = [];
    const wrapped = wrapRuntimeMessageBatch(
      cloudflareBatch("yurucommu-delivery", settled) as never,
      "cloudflare",
    );
    expect(wrapped.queue).toBe("yurucommu-delivery");
    expect(wrapped.messages[0]?.body).toEqual({ type: "deliver_endpoint" });
    wrapped.ackAll();
    expect(settled).toEqual(["ackAll"]);
  });

  test("carries the same queue identity and settles through the facade batch", () => {
    const settled: string[] = [];
    const wrapped = wrapRuntimeMessageBatch(
      facadeBatch("yurucommu-delivery", settled) as never,
      "portable",
    );
    expect(wrapped.queue).toBe("yurucommu-delivery");
    expect(wrapped.messages[0]?.body).toEqual({ type: "deliver_endpoint" });
    wrapped.ackAll();
    expect(settled).toEqual(["ackAll"]);
  });

  test("refuses a batch whose shape contradicts the declared lane", () => {
    expect(() =>
      wrapRuntimeMessageBatch(cloudflareBatch("q", []) as never, "portable"),
    ).toThrow(/MessageBatch/);
    expect(() =>
      wrapRuntimeMessageBatch(facadeBatch("q", []) as never, "cloudflare"),
    ).toThrow(/acknowledgeAll/);
  });
});

describe("generated entry lane behavior", () => {
  const entryFile = new URL(
    "../dist/yurucommu-entry.lane-test.ts",
    import.meta.url,
  );
  let entry: {
    default: {
      fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>;
      queue(batch: unknown, env: unknown, ctx: unknown): Promise<void>;
      scheduled(controller: unknown, env: unknown, ctx: unknown): Promise<void>;
    };
  };

  afterAll(async () => {
    await rm(entryFile, { force: true });
  });

  async function loadEntry() {
    if (entry) return entry;
    await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
    await writeFile(entryFile, createEntrySource({}));
    entry = (await import(
      pathToFileURL(entryFile.pathname).href
    )) as typeof entry;
    return entry;
  }

  // Neither of these can be told apart from its counterpart by shape, which is
  // exactly why the lane is declared: `edge.kv` and a KV namespace expose the
  // same five methods.
  const kv = () => ({
    get: async () => null,
    getWithMetadata: async () => null,
    put: async () => undefined,
    delete: async () => undefined,
    list: async () => ({ keys: [], list_complete: true, listComplete: true }),
  });
  const nativeD1 = () => ({
    prepare: () => ({}),
    batch: async () => [],
    exec: async () => ({}),
  });
  const edgeSql = () => ({
    execute: async () => ({ rows: [], rowsWritten: 0 }),
    query: async () => ({ rows: [], rowsWritten: 0 }),
    transaction: async () => [],
  });

  function env(overrides: Record<string, unknown> = {}) {
    return {
      DB: nativeD1(),
      KV: kv(),
      APP_URL: "https://yurucommu.example.test",
      YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
      // Configured on both sides, so an unrecognised queue name is rejected
      // before it can reach the core's unknown-queue acknowledgement.
      DELIVERY_QUEUE_NAME: "configured-delivery",
      DELIVERY_DLQ_NAME: "configured-delivery-dlq",
      ...overrides,
    };
  }

  function cloudflareBatch(settled: string[], queue = "some-other-queue") {
    return {
      queue,
      messages: [],
      ackAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  function facadeBatch(settled: string[], queue = "some-other-queue") {
    return {
      batchId: "b1",
      queue,
      messages: [],
      acknowledgeAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  test("generated fetch, queue, and scheduled entrypoints refuse a missing salt before binding effects on both lanes", async () => {
    const { default: worker } = await loadEntry();

    for (const lane of ["cloudflare", "portable"] as const) {
      const effects = {
        database: 0,
        kv: 0,
        objects: 0,
        queue: 0,
        batch: 0,
        context: 0,
      };
      const trackedKv = {
        get: async () => {
          effects.kv += 1;
          return null;
        },
        getWithMetadata: async () => {
          effects.kv += 1;
          return null;
        },
        put: async () => {
          effects.kv += 1;
        },
        delete: async () => {
          effects.kv += 1;
        },
        list: async () => {
          effects.kv += 1;
          return { keys: [], list_complete: true, listComplete: true };
        },
      };
      const nativeDatabase = {
        prepare: () => {
          effects.database += 1;
          return {
            bind: () => ({}),
            first: async () => null,
            all: async () => ({ results: [], success: true }),
            run: async () => ({ success: true }),
          };
        },
        batch: async () => {
          effects.database += 1;
          return [];
        },
        exec: async () => {
          effects.database += 1;
          return { count: 0, duration: 0 };
        },
      };
      const portableDatabase = {
        execute: async () => {
          effects.database += 1;
          return { rows: [], rowsWritten: 0 };
        },
        query: async () => {
          effects.database += 1;
          return { rows: [], rowsWritten: 0 };
        },
        transaction: async () => {
          effects.database += 1;
          return [];
        },
      };
      const nativeObjects = {
        head: async () => {
          effects.objects += 1;
          return null;
        },
        get: async () => {
          effects.objects += 1;
          return null;
        },
        put: async () => {
          effects.objects += 1;
          return {};
        },
        delete: async () => {
          effects.objects += 1;
        },
        list: async () => {
          effects.objects += 1;
          return { objects: [], truncated: false };
        },
        createMultipartUpload: async () => {
          effects.objects += 1;
          return {};
        },
        resumeMultipartUpload: () => {
          effects.objects += 1;
          return {};
        },
      };
      const portableObjects = {
        head: async () => {
          effects.objects += 1;
          return null;
        },
        get: async () => {
          effects.objects += 1;
          return null;
        },
        put: async () => {
          effects.objects += 1;
          return {};
        },
        delete: async () => {
          effects.objects += 1;
        },
        list: async () => {
          effects.objects += 1;
          return { objects: [], prefixes: [], truncated: false };
        },
      };
      const queueProducer = {
        send: async () => {
          effects.queue += 1;
        },
        sendBatch: async () => {
          effects.queue += 1;
        },
      };
      const bindings = {
        DB: lane === "cloudflare" ? nativeDatabase : portableDatabase,
        KV: trackedKv,
        MEDIA: lane === "cloudflare" ? nativeObjects : portableObjects,
        DELIVERY_QUEUE: queueProducer,
        DELIVERY_DLQ: queueProducer,
        DELIVERY_QUEUE_NAME: "configured-delivery",
        DELIVERY_DLQ_NAME: "configured-delivery-dlq",
        APP_URL: "https://yurucommu.example.test",
        YURUCOMMU_SESSION_HASH_SALT: undefined,
        ...(lane === "portable" ? { YURUCOMMU_RUNTIME_LANE: "portable" } : {}),
      };
      const batch =
        lane === "cloudflare"
          ? {
              queue: "configured-delivery",
              messages: [],
              ackAll: () => {
                effects.batch += 1;
              },
              retryAll: () => {
                effects.batch += 1;
              },
            }
          : {
              batchId: "salt-guard-test",
              queue: "configured-delivery",
              messages: [],
              acknowledgeAll: () => {
                effects.batch += 1;
              },
              retryAll: () => {
                effects.batch += 1;
              },
            };
      const context = {
        waitUntil: () => {
          effects.context += 1;
        },
      };
      const invocations = [
        [
          "fetch",
          () =>
            worker.fetch(
              new Request("https://yurucommu.example.test/readyz"),
              bindings,
              context,
            ),
        ],
        ["queue", () => worker.queue(batch, bindings, context)],
        [
          "scheduled",
          () =>
            worker.scheduled(
              { scheduledTime: 0, cron: "0 * * * *" },
              bindings,
              context,
            ),
        ],
      ] as const;

      for (const [name, invoke] of invocations) {
        let failure: unknown;
        try {
          await invoke();
        } catch (error) {
          failure = error;
        }
        expect(
          failure,
          `${lane} ${name} must refuse a missing session salt`,
        ).toBeInstanceOf(Error);
        expect((failure as Error).message).toMatch(
          /YURUCOMMU_SESSION_HASH_SALT/,
        );
      }
      expect(effects).toEqual({
        database: 0,
        kv: 0,
        objects: 0,
        queue: 0,
        batch: 0,
        context: 0,
      });
    }
  });

  test("the raw Cloudflare lane also retries an unknown queue", async () => {
    const { default: worker } = await loadEntry();
    const settled: string[] = [];
    await expect(
      worker.queue(cloudflareBatch(settled), env(), {}),
    ).rejects.toThrow(/queue identity/i);
    expect(settled).toEqual([]);
  });

  test("portable retries a queue whose identity cannot be matched", async () => {
    const { default: worker } = await loadEntry();
    const settled: string[] = [];
    await expect(
      worker.queue(
        facadeBatch(settled, "tsq-physical-name"),
        env({ YURUCOMMU_RUNTIME_LANE: "portable", DB: edgeSql() }),
        {},
      ),
    ).rejects.toThrow(/queue identity/i);
    expect(settled).toEqual([]);
  });

  test("refuses a lane the build does not know rather than defaulting", async () => {
    const { default: worker } = await loadEntry();
    await expect(
      worker.queue(
        cloudflareBatch([]),
        env({ YURUCOMMU_RUNTIME_LANE: "takoform-v1" }),
        {},
      ),
    ).rejects.toThrow("YURUCOMMU_RUNTIME_LANE");
  });

  test("refuses a declaration the arriving bindings or batch contradict", async () => {
    const { default: worker } = await loadEntry();
    // Facade batch, undeclared lane.
    await expect(worker.queue(facadeBatch([]), env(), {})).rejects.toThrow(
      /acknowledgeAll/,
    );
    // Portable declared, raw D1 binding.
    await expect(
      worker.queue(
        facadeBatch([]),
        env({ YURUCOMMU_RUNTIME_LANE: "portable" }),
        {},
      ),
    ).rejects.toThrow(/D1Database/);
  });

  // The queue identity is read off the wrapped batch, so a host that invokes
  // the consumer without one fails closed on either lane rather than falling
  // back to a guessed delivery-queue name.
  test("fails closed when a facade invocation carries no queue identity", async () => {
    const { default: worker } = await loadEntry();
    await expect(
      worker.queue(
        facadeBatch([], " "),
        {
          DB: edgeSql(),
          KV: kv(),
          APP_URL: "https://yurucommu.example.test",
          YURUCOMMU_RUNTIME_LANE: "portable",
          YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
        },
        {},
      ),
    ).rejects.toThrow("Queue invocation has no native identity");
  });
});

// What the module's two plain variables buy, run rather than read. The engine
// routes a queue batch by comparing `batch.queue` against `DELIVERY_QUEUE_NAME`
// and `DELIVERY_DLQ_NAME`, and its built-in fallbacks are the queue names of an
// install left at the default `project_name`. A renamed install that projected
// neither variable matched neither name, so every federation delivery was acked
// as "unknown queue" and drained nowhere — and the dead-letter batches that
// carry the recovery path were dropped the same way.
describe("delivery routing in a renamed install", () => {
  const prefix = "acme-social";
  const deliveryQueue = `${prefix}-delivery`;
  const deliveryDlq = `${prefix}-delivery-dlq`;

  const entryFile = new URL(
    "../dist/yurucommu-entry.routing-test.ts",
    import.meta.url,
  );
  let entry: {
    default: {
      queue(batch: unknown, env: unknown, ctx: unknown): Promise<void>;
    };
  };

  afterAll(async () => {
    await rm(entryFile, { force: true });
  });

  async function loadEntry() {
    if (entry) return entry;
    await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
    await writeFile(entryFile, createEntrySource({}));
    entry = (await import(
      pathToFileURL(entryFile.pathname).href
    )) as typeof entry;
    return entry;
  }

  const kv = () => ({
    get: async () => null,
    getWithMetadata: async () => null,
    put: async () => undefined,
    delete: async () => undefined,
    list: async () => ({ keys: [], list_complete: true, listComplete: true }),
  });
  const nativeD1 = () => ({
    prepare: () => ({}),
    batch: async () => [],
    exec: async () => ({}),
  });
  const edgeSql = () => ({
    execute: async () => ({ rows: [], rowsWritten: 0 }),
    query: async () => ({ rows: [], rowsWritten: 0 }),
    transaction: async () => [],
  });

  // A body neither wire validator accepts. Both batch handlers ack such a
  // message and say which one they are in the structured log, so the same
  // input tells the two apart; an unrecognised queue never reaches either.
  function batchOn(queue: string, settled: string[]) {
    return {
      queue,
      messages: [
        {
          id: "m1",
          timestamp: new Date("2026-09-01T00:00:00.000Z"),
          attempts: 1,
          body: { type: "not-a-delivery-message" },
          ack: () => settled.push("ack:m1"),
          retry: () => settled.push("retry:m1"),
        },
      ],
      ackAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  function portableBatchOn(queue: string, settled: string[]) {
    return {
      batchId: "b1",
      queue,
      messages: [
        {
          id: "m1",
          timestampMillis: Date.parse("2026-09-01T00:00:00.000Z"),
          attempts: 1,
          body: {
            encoding: "base64",
            data: btoa(JSON.stringify({ type: "not-a-delivery-message" })),
          },
          acknowledge: () => settled.push("ack:m1"),
          retry: () => settled.push("retry:m1"),
        },
      ],
      acknowledgeAll: () => settled.push("ackAll"),
      retryAll: () => settled.push("retryAll"),
    };
  }

  // The engine reports through the console, and the delivery path also logs the
  // stub database refusing its outbox sweeps. Collect the lines rather than
  // letting either kind reach the test output.
  async function routeBatch(
    queue: string,
    env: Record<string, unknown>,
  ): Promise<{ settled: string[]; events: string[]; failure: unknown }> {
    const { default: worker } = await loadEntry();
    const settled: string[] = [];
    const lines: string[] = [];
    const console_ = {
      log: console.log,
      warn: console.warn,
      error: console.error,
    };
    const collect = (...parts: unknown[]) => lines.push(parts.join(" "));
    let failure: unknown;
    console.log = collect;
    console.warn = collect;
    console.error = collect;
    try {
      try {
        await worker.queue(
          env.YURUCOMMU_RUNTIME_LANE === "portable"
            ? portableBatchOn(queue, settled)
            : batchOn(queue, settled),
          {
            DB:
              env.YURUCOMMU_RUNTIME_LANE === "portable"
                ? edgeSql()
                : nativeD1(),
            KV: kv(),
            APP_URL: "https://acme.example.test",
            YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
            ...env,
          },
          {},
        );
      } catch (error) {
        failure = error;
      }
    } finally {
      console.log = console_.log;
      console.warn = console_.warn;
      console.error = console_.error;
    }
    const events = Array.from(
      lines.join("\n").matchAll(/"event":"([^"]+)"/g),
      (match) => match[1],
    );
    return { settled, events, failure };
  }

  // The derivation this whole block assumes: one prefix names the Capsule, both
  // queues, and both variables. Renaming the install moves all four together.
  test("the module derives both queue names and both variables from one prefix", () => {
    expect(takoformModuleSource).toContain(
      'delivery_queue_name = "${local.prefix}-delivery"',
    );
    expect(takoformModuleSource).toContain(
      'delivery_dlq_name   = "${local.prefix}-delivery-dlq"',
    );
    expect(takoformModuleSource).toMatch(
      /DELIVERY_QUEUE_NAME\s*=\s*local\.delivery_queue_name/,
    );
    expect(takoformModuleSource).toMatch(
      /DELIVERY_DLQ_NAME\s*=\s*local\.delivery_dlq_name/,
    );
  });

  test("a batch on the renamed delivery queue reaches the delivery handler", async () => {
    const { settled, events, failure } = await routeBatch(deliveryQueue, {
      DELIVERY_QUEUE_NAME: deliveryQueue,
      DELIVERY_DLQ_NAME: deliveryDlq,
    });
    expect(events).toContain("delivery.queue.invalid_message");
    expect(events).not.toContain("queue.unknown");
    expect(failure).toBeUndefined();
    // The delivery handler settles per message; the unknown-queue path would
    // have discarded the batch whole.
    expect(settled).toEqual(["ack:m1"]);
  });

  test("a batch on the renamed dead-letter queue reaches the DLQ handler", async () => {
    const { settled, events, failure } = await routeBatch(deliveryDlq, {
      DELIVERY_QUEUE_NAME: deliveryQueue,
      DELIVERY_DLQ_NAME: deliveryDlq,
    });
    expect(events).toContain("delivery.dlq.invalid_message");
    expect(events).not.toContain("delivery.queue.invalid_message");
    expect(events).not.toContain("queue.unknown");
    expect(failure).toBeUndefined();
    expect(settled).toEqual(["ack:m1"]);
  });

  test("portable logical names route both consumers to their distinct handlers", async () => {
    const bindings = {
      YURUCOMMU_RUNTIME_LANE: "portable",
      DELIVERY_QUEUE_NAME: deliveryQueue,
      DELIVERY_DLQ_NAME: deliveryDlq,
    };
    const delivery = await routeBatch(deliveryQueue, bindings);
    const dlq = await routeBatch(deliveryDlq, bindings);
    expect(delivery.failure).toBeUndefined();
    expect(delivery.events).toContain("delivery.queue.invalid_message");
    expect(delivery.settled).toEqual(["ack:m1"]);
    expect(dlq.failure).toBeUndefined();
    expect(dlq.events).toContain("delivery.dlq.invalid_message");
    expect(dlq.settled).toEqual(["ack:m1"]);
  });

  test("portable name mismatch retries the delivered message", async () => {
    const result = await routeBatch("tsq-physical-name", {
      YURUCOMMU_RUNTIME_LANE: "portable",
      DELIVERY_QUEUE_NAME: deliveryQueue,
      DELIVERY_DLQ_NAME: deliveryDlq,
    });
    expect(result.failure).toBeInstanceOf(Error);
    expect(String(result.failure)).toContain("Unrecognized queue identity");
    expect(result.events).not.toContain("queue.unknown");
    expect(result.settled).toEqual([]);
  });

  // A name mismatch must be retried; the core's unknown-queue path would
  // acknowledge and discard the batch, including dead-letter repair work.
  test("a mismatched dead-letter identity is retried rather than drained", async () => {
    const { settled, events, failure } = await routeBatch(deliveryDlq, {
      DELIVERY_QUEUE_NAME: "yurucommu-delivery",
      DELIVERY_DLQ_NAME: "yurucommu-delivery-dlq",
    });
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("Unrecognized queue identity");
    expect(events).not.toContain("queue.unknown");
    expect(settled).toEqual([]);
  });

  test("missing identities cannot silently treat the DLQ as delivery", async () => {
    const { settled, events, failure } = await routeBatch(deliveryDlq, {});
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("must both be declared");
    expect(events).not.toContain("queue.unknown");
    expect(settled).toEqual([]);
  });

  test("identical delivery and DLQ names refuse before either handler settles", async () => {
    const { settled, events, failure } = await routeBatch(deliveryQueue, {
      DELIVERY_QUEUE_NAME: deliveryQueue,
      DELIVERY_DLQ_NAME: deliveryQueue,
    });
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("identities must be distinct");
    expect(events).not.toContain("queue.unknown");
    expect(settled).toEqual([]);
  });
});

// What the entry does about the public origin, run rather than read. The
// generated module and this file resolve `@takosjp/yurucommu-core/server` to
// the same module instance, so the isolate-level observation the core caches is
// shared and has to be cleared between cases.
describe("public origin per lane", () => {
  const entryFile = new URL(
    "../dist/yurucommu-entry.origin-test.ts",
    import.meta.url,
  );
  let entry: {
    default: {
      fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>;
      queue(batch: unknown, env: unknown, ctx: unknown): Promise<void>;
    };
  };

  beforeEach(() => {
    resetObservedPublicOrigin();
  });

  afterAll(async () => {
    resetObservedPublicOrigin();
    await rm(entryFile, { force: true });
  });

  async function loadEntry() {
    if (entry) return entry;
    await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
    await writeFile(entryFile, createEntrySource({}));
    entry = (await import(
      pathToFileURL(entryFile.pathname).href
    )) as typeof entry;
    return entry;
  }

  // The `edge.kv` facade carries bytes, which is what makes an observed origin
  // a real round trip through the binding rather than a string handed back.
  function edgeKv() {
    const store = new Map<string, Uint8Array>();
    const writes: string[] = [];
    return {
      writes,
      read(key: string): string | undefined {
        const value = store.get(key);
        return value === undefined
          ? undefined
          : new TextDecoder().decode(value);
      },
      get: async (key: string) => store.get(key) ?? null,
      getWithMetadata: async (key: string) => {
        const value = store.get(key);
        return value === undefined ? null : { value };
      },
      // `edge.kv` is a byte store, but its `put` also accepts a string — and
      // that is the shape the core hands it. A fake that echoed the string back
      // from `get` would never exercise the decode the real binding forces.
      put: async (key: string, value: string | Uint8Array) => {
        writes.push(key);
        store.set(
          key,
          typeof value === "string" ? new TextEncoder().encode(value) : value,
        );
      },
      delete: async (key: string) => {
        store.delete(key);
      },
      list: async () => ({ keys: [], listComplete: true }),
    };
  }

  function nativeKv() {
    const store = new Map<string, string>();
    const writes: string[] = [];
    return {
      writes,
      read: (key: string) => store.get(key),
      get: async (key: string) => store.get(key) ?? null,
      getWithMetadata: async () => null,
      put: async (key: string, value: string) => {
        writes.push(key);
        store.set(key, value);
      },
      delete: async (key: string) => {
        store.delete(key);
      },
      list: async () => ({ keys: [], list_complete: true, listComplete: true }),
    };
  }

  const edgeSql = () => ({
    execute: async () => ({ rows: [], rowsWritten: 0 }),
    query: async () => ({ rows: [], rowsWritten: 0 }),
    transaction: async () => [],
  });
  const nativeD1 = () => ({
    prepare: () => ({}),
    batch: async () => [],
    exec: async () => ({}),
  });

  async function health(response: Response): Promise<string[]> {
    const body = (await response.json()) as { missingBindings: string[] };
    return body.missingBindings;
  }

  // The whole reason the rule exists: a Takoform `WorkerEndpoint` allocates the
  // public origin after the `WorkerVersion` that would have carried `APP_URL` is
  // already immutable, so the only place the origin is ever spoken is on the
  // requests the Host routes here.
  test("portable without APP_URL establishes the origin from the request and pins it", async () => {
    const { default: worker } = await loadEntry();
    const kv = edgeKv();
    const response = await worker.fetch(
      new Request("https://pinned.example.test/healthz"),
      {
        DB: edgeSql(),
        KV: kv,
        YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
        YURUCOMMU_RUNTIME_LANE: "portable",
      },
      {},
    );

    expect(await health(response)).not.toContain("APP_URL");
    expect(kv.writes).toEqual([CANONICAL_ORIGIN_KV_KEY]);
    expect(kv.read(CANONICAL_ORIGIN_KV_KEY)).toBe(
      "https://pinned.example.test",
    );
  });

  // First writer wins, whatever `Host` a later request carries.
  test("portable keeps the pinned origin against a request from another host", async () => {
    const { default: worker } = await loadEntry();
    const kv = edgeKv();
    await kv.put(
      CANONICAL_ORIGIN_KV_KEY,
      new TextEncoder().encode("https://first.example.test"),
    );
    kv.writes.length = 0;

    await worker.fetch(
      new Request("https://second.example.test/healthz"),
      {
        DB: edgeSql(),
        KV: kv,
        YURUCOMMU_RUNTIME_LANE: "portable",
        YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
      },
      {},
    );

    expect(kv.writes).toEqual([]);
    expect(kv.read(CANONICAL_ORIGIN_KV_KEY)).toBe("https://first.example.test");
  });

  // The lane wrangler deploys to. `APP_URL` is authoritative and nothing is
  // observed, cached, or written — this is exactly the previous behavior.
  test("cloudflare with APP_URL is untouched", async () => {
    const { default: worker } = await loadEntry();
    const kv = nativeKv();
    const bindings = {
      DB: nativeD1(),
      KV: kv,
      APP_URL: "https://configured.example.test",
      YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
    };

    expect(
      await health(
        await worker.fetch(
          new Request("https://workers-dev.example.test/healthz"),
          bindings,
          {},
        ),
      ),
    ).not.toContain("APP_URL");

    const discovery = (await (
      await worker.fetch(
        new Request("https://workers-dev.example.test/.well-known/yurucommu"),
        bindings,
        {},
      )
    ).json()) as { server: { canonicalOrigin: string } };
    expect(discovery.server.canonicalOrigin).toBe(
      "https://configured.example.test",
    );
    expect(kv.writes).toEqual([]);
  });

  // The rule does not depend on the lane (core >= 4.1.3). A Takoform Host
  // allocates exactly one endpoint whichever lane the Worker runs on, so the
  // first https request already carries the right name; an operator who wants
  // a different hostname among several sets `APP_URL`, which always wins.
  test("cloudflare without APP_URL establishes the origin from the request and pins it", async () => {
    const { default: worker } = await loadEntry();
    const kv = nativeKv();
    const response = await worker.fetch(
      new Request("https://workers-dev.example.test/healthz"),
      {
        DB: nativeD1(),
        KV: kv,
        YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
      },
      {},
    );

    expect(await health(response)).not.toContain("APP_URL");
    expect(kv.writes).toEqual([CANONICAL_ORIGIN_KV_KEY]);
    expect(kv.read(CANONICAL_ORIGIN_KV_KEY)).toBe(
      "https://workers-dev.example.test",
    );
  });

  // Only an https request URL may name the instance. A proxy that terminates
  // TLS and speaks plain http to the Worker establishes nothing and must set
  // `APP_URL`; the readiness report says so instead of pinning "http://".
  test("cloudflare on plain http from a routable host establishes nothing and says so", async () => {
    const { default: worker } = await loadEntry();
    const kv = nativeKv();
    const response = await worker.fetch(
      new Request("http://workers-dev.example.test/healthz"),
      {
        DB: nativeD1(),
        KV: kv,
        YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
      },
      {},
    );

    expect(await health(response)).toContain("APP_URL");
    expect(kv.writes).toEqual([]);
  });

  function facadeBatch(queue: string) {
    return {
      batchId: "b1",
      queue,
      messages: [],
      acknowledgeAll: () => undefined,
      retryAll: () => undefined,
    };
  }

  // Delivery signs from this instance's own actor ids. Throwing retries the
  // batch after traffic has established an origin; the alternative is
  // `undefined/ap/users/...` cached by every peer it reached.
  test("queue with no origin at all fails closed", async () => {
    const { default: worker } = await loadEntry();
    await expect(
      worker.queue(
        facadeBatch("yurucommu-delivery"),
        {
          DB: edgeSql(),
          KV: edgeKv(),
          YURUCOMMU_RUNTIME_LANE: "portable",
          YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
        },
        {},
      ),
    ).rejects.toBeInstanceOf(PublicOriginError);
  });

  test("queue reads the origin a request already pinned", async () => {
    const { default: worker } = await loadEntry();
    const kv = edgeKv();
    await worker.fetch(
      new Request("https://pinned.example.test/healthz"),
      {
        DB: edgeSql(),
        KV: kv,
        YURUCOMMU_RUNTIME_LANE: "portable",
        YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
      },
      {},
    );
    resetObservedPublicOrigin();

    // The identity guard rejects this batch only after the background origin
    // was resolved without an APP_URL or request on this invocation.
    await expect(
      worker.queue(
        facadeBatch("some-other-queue"),
        {
          DB: edgeSql(),
          KV: kv,
          YURUCOMMU_RUNTIME_LANE: "portable",
          YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
          DELIVERY_QUEUE_NAME: "yurucommu-delivery",
          DELIVERY_DLQ_NAME: "yurucommu-delivery-dlq",
        },
        {},
      ),
    ).rejects.toThrow(/queue identity/i);
    expect(kv.read(CANONICAL_ORIGIN_KV_KEY)).toBe(
      "https://pinned.example.test",
    );
  });
});

// The embedded asset table is looked up with the request path. As a plain
// object literal it inherited Object.prototype, so a path such as /constructor
// or /__proto__ resolved to a prototype member instead of to nothing, and
// decoding that member's missing body threw: an HTTP 500 for anyone who typed
// one. Only the table's own entries are assets.
describe("embedded asset lookup", () => {
  const entryFile = new URL(
    "../dist/yurucommu-entry.asset-own-key-test.ts",
    import.meta.url,
  );
  const origin = "https://yurucommu.example.test";
  const shell = '<title>Yurucommu</title><div id="root"></div>';
  let worker: {
    fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>;
  };

  afterAll(async () => {
    await rm(entryFile, { force: true });
    resetObservedPublicOrigin();
  });

  async function loadWorker() {
    if (worker) return worker;
    await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
    await writeFile(
      entryFile,
      createEntrySource({
        "index.html": {
          contentType: "text/html; charset=utf-8",
          body: btoa(shell),
        },
        "icons/app.svg": {
          contentType: "image/svg+xml",
          body: btoa("<svg/>"),
        },
      }),
    );
    worker = (
      (await import(pathToFileURL(entryFile.pathname).href)) as {
        default: typeof worker;
      }
    ).default;
    return worker;
  }

  const env = () => ({
    DB: {
      prepare: () => ({
        bind: () => ({}),
        first: async () => null,
        all: async () => ({ results: [], success: true }),
        run: async () => ({ success: true }),
      }),
      batch: async () => [],
      exec: async () => ({ count: 0, duration: 0 }),
    },
    KV: {
      get: async () => null,
      getWithMetadata: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
      list: async () => ({ keys: [], list_complete: true, listComplete: true }),
    },
    APP_URL: origin,
    YURUCOMMU_SESSION_HASH_SALT: "synthetic-test-session-salt",
    DELIVERY_QUEUE_NAME: "configured-delivery",
    DELIVERY_DLQ_NAME: "configured-delivery-dlq",
  });

  test("an Object.prototype member name is not an asset", async () => {
    const { fetch } = await loadWorker();
    for (const name of [
      "constructor",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "isPrototypeOf",
      "__proto__",
      "__defineGetter__",
    ]) {
      for (const accept of ["*/*", "text/html"]) {
        const response = await fetch(
          new Request(`${origin}/${name}`, { headers: { accept } }),
          env(),
          {},
        );
        // Extensionless and not an asset: the SPA shell, like any client route.
        expect(response.status, `/${name} (${accept})`).toBe(200);
        expect(response.headers.get("content-type")).toBe(
          "text/html; charset=utf-8",
        );
        expect(await response.text()).toBe(shell);
      }
      // With an extension it is a missing file, not the shell.
      const withExtension = await fetch(
        new Request(`${origin}/${name}.js`),
        env(),
        {},
      );
      expect(withExtension.status, `/${name}.js`).toBe(404);
    }
  });

  test("the table's own entries are still served", async () => {
    const { fetch } = await loadWorker();
    const response = await fetch(
      new Request(`${origin}/icons/app.svg`),
      env(),
      {},
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(await response.text()).toBe("<svg/>");
  });

  test("HEAD and decoded paths keep the asset headers without a body", async () => {
    const { fetch } = await loadWorker();
    const icon = await fetch(
      new Request(`${origin}/icons%2Fapp.svg`, { method: "HEAD" }),
      env(),
      {},
    );
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/svg+xml");
    expect(icon.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await icon.text()).toBe("");

    const navigation = await fetch(
      new Request(`${origin}/some/page`, {
        method: "HEAD",
        headers: { accept: "text/html" },
      }),
      env(),
      {},
    );
    expect(navigation.status).toBe(200);
    expect(navigation.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(navigation.headers.get("cache-control")).toBe("no-cache");
    expect(await navigation.text()).toBe("");
  });

  test("an explicit ASSETS binding still takes precedence over embedded assets", async () => {
    const { fetch } = await loadWorker();
    const paths: string[] = [];
    const response = await fetch(
      new Request(`${origin}/icons/app.svg`),
      {
        ...env(),
        ASSETS: {
          async fetch(input: RequestInfo | URL) {
            const request =
              input instanceof Request ? input : new Request(input);
            paths.push(new URL(request.url).pathname);
            return new Response("external asset", {
              headers: { "content-type": "text/plain" },
            });
          },
        },
      },
      {},
    );
    expect(paths).toEqual(["/icons/app.svg"]);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(await response.text()).toBe("external asset");
  });
});
