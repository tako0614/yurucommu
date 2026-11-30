import { wrapEdgeObjectsAsBucket } from "@takosjp/yurucommu-core/server";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepareTakoformV2Artifacts,
  prepareTakoformV2Publication,
  takoformV2Migrations,
} from "./prepare-takoform-v2-artifacts.ts";
import { prepareTakoformV2QaSource } from "./prepare-takoform-v2-qa-source.ts";
import {
  adaptTakoformV2ObjectBucket,
  handleTakoformV2Queue,
} from "./yurucommu-takoform-v2-worker.ts";

const schema = new URL(
  "../deploy/takoform/migrations/schema-bundle.json",
  import.meta.url,
);

test("v2 module stays out of the install catalog until explicitly adopted", async () => {
  const module = new URL("../deploy/takoform-v2/", import.meta.url);
  expect(
    (await readdir(module)).filter((name) =>
      /\.(?:tf|tofu)(?:\.json)?$/u.test(name),
    ),
  ).toEqual([]);
  for (const template of ["main.tf.template", "outputs.tf.template"]) {
    const source = await readFile(new URL(template, module), "utf8");
    const result = spawnSync("tofu", ["fmt", "-"], {
      input: source,
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(source);
  }
});

test("private v2 QA overlay preserves the released modules and materializes the selected source", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "yuru-v2-qa-source-"));
  const first = join(scratch, "qa-source");
  const manifestPath = ".well-known/takosumi.json";
  const readSource = (path: string) =>
    readFile(new URL(`../${path}`, import.meta.url));
  try {
    const inventory = await prepareTakoformV2QaSource(first);
    expect(await prepareTakoformV2QaSource(join(scratch, "repeat"))).toEqual(
      inventory,
    );
    await expect(prepareTakoformV2QaSource(first)).rejects.toThrow("EEXIST");
    const { modulePath, files } = inventory;
    expect(modulePath).toBe("deploy/takoform-v2");
    const templates = [`${modulePath}/main.tf`, `${modulePath}/outputs.tf`];
    expect(files.map(({ path }) => path)).toEqual([manifestPath, ...templates]);
    for (const { path, sha256 } of files) {
      expect(
        createHash("sha256")
          .update(await readFile(join(first, path)))
          .digest("hex"),
      ).toBe(sha256);
    }
    for (const template of templates) {
      expect(await readFile(join(first, template))).toEqual(
        await readSource(`${template}.template`),
      );
    }
    const published = JSON.parse((await readSource(manifestPath)).toString());
    const privateManifest = JSON.parse(
      await readFile(join(first, manifestPath), "utf8"),
    );
    const { [modulePath]: selected, ...retained } =
      privateManifest.install.modules;
    expect(retained).toEqual(published.install.modules);
    const v1 = retained["deploy/takoform"];
    expect(selected.requires).toEqual(v1.requires);
    expect(selected.interfaces).toEqual(v1.interfaces);
    expect(selected.sourceBuild).toBeUndefined();
    expect(selected.inputs).toEqual([
      ...v1.inputs,
      expect.objectContaining({
        name: "artifacts",
        type: "json",
        source: { kind: "user" },
        required: true,
      }),
    ]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("v2 SQL preserves seeded rows in the foreign-key-safe rebuilds", async () => {
  const original = JSON.parse(await readFile(schema, "utf8"));
  const migrations = takoformV2Migrations(original);
  expect(
    migrations
      .filter((entry, i) => entry.sql !== original.entries[i].sql)
      .map(({ name }) => name),
  ).toEqual([
    "0003_activity_remote_object_edges.sql",
    "0011_drop_remote_actor_fks.sql",
  ]);
  const db = new Database(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    for (const { name, sql } of migrations) {
      if (name.startsWith("0003_")) {
        db.exec(`
          INSERT INTO actors (ap_id,type,preferred_username,inbox,outbox,followers_url,following_url,public_key_pem,private_key_pem)
          VALUES ('actor','Person','actor','i','o','f','g','fixture-pk','fixture-sk');
          INSERT INTO activities (ap_id,type,actor_ap_id,raw_json) VALUES ('activity','Create','actor','{}');
          INSERT INTO inbox (actor_ap_id,activity_ap_id,read) VALUES ('actor','activity',1);
        `);
      }
      if (name.startsWith("0011_")) {
        db.exec(`
          INSERT INTO objects (ap_id, attributed_to) VALUES ('object', 'actor');
          INSERT INTO likes (actor_ap_id, object_ap_id) VALUES ('actor', 'object');
          INSERT INTO bookmarks (actor_ap_id, object_ap_id) VALUES ('actor', 'object');
          INSERT INTO object_recipients (object_ap_id, recipient_ap_id, type)
          VALUES ('object','actor','to');
        `);
      }
      expect(sql).not.toMatch(/^\s*pragma\s/imu);
      db.transaction(() => db.exec(sql)).immediate();
      if (name.startsWith("0003_")) {
        expect(
          db.query("SELECT activity_ap_id, read FROM inbox").all(),
        ).toEqual([{ activity_ap_id: "activity", read: 1 }]);
      }
      if (name.startsWith("0011_")) {
        for (const table of ["likes", "bookmarks", "object_recipients"]) {
          expect(db.query(`SELECT object_ap_id FROM ${table}`).all()).toEqual([
            { object_ap_id: "object" },
          ]);
        }
      }
    }
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});

test("lists exactly the publication payloads before their manifests", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "yuru-takoform-v2-test-"));
  const output = join(scratch, "release");
  const root = "https://artifacts.example.invalid/yuru/commit/";
  try {
    const { forms, artifacts, files } = await prepareTakoformV2Publication(
      output,
      root,
      new URL(import.meta.url),
      schema,
    );
    expect(forms).toEqual({
      worker: "https://edge.forms.takoform.com/forms/WorkerBundle/0.2.0/",
      schema: "https://edge.forms.takoform.com/forms/SQLiteMigrationSet/0.2.0/",
    });
    expect(files.slice(-2).map((file) => file.path)).toEqual([
      "worker-manifest.json",
      "schema-manifest.json",
    ]);
    const emitted = (await readdir(output, { recursive: true })).filter(
      (path) => path !== "migrations",
    );
    expect(files.map((file) => file.path).sort()).toEqual(emitted.sort());
    for (const file of files) {
      expect(file.url).toBe(root + file.path);
      const bytes = await readFile(join(output, file.path));
      expect(file.sizeBytes).toBe(bytes.byteLength);
      expect(file.sha256).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
    }
    const payloads = [];
    for (const [kind, artifact] of Object.entries(artifacts)) {
      const path = kind + "-manifest.json";
      const manifest = await readFile(join(output, path));
      expect(artifact.url).toBe(root + path);
      expect(artifact.sha256).toBe(
        createHash("sha256").update(manifest).digest("hex"),
      );
      const parsed = JSON.parse(manifest.toString());
      if (kind === "worker")
        expect(parsed.entrypoint).toBe(parsed.files[0].path);
      payloads.push(...parsed.files);
    }
    expect(
      files.slice(0, -2).map(({ path, url, sha256, mediaType }) => ({
        path,
        url,
        sha256,
        mediaType,
      })),
    ).toEqual(payloads);
    expect(
      await prepareTakoformV2Artifacts(
        join(scratch, "variables"),
        root,
        new URL(import.meta.url),
        schema,
      ),
    ).toEqual({ artifacts });
    await expect(
      prepareTakoformV2Artifacts(
        output,
        root,
        new URL(import.meta.url),
        schema,
      ),
    ).rejects.toThrow("EEXIST");
    await expect(
      prepareTakoformV2Artifacts(
        output,
        root + "?token=fixture",
        new URL(import.meta.url),
        schema,
      ),
    ).rejects.toThrow("no credentials, query, or fragment");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the v2 bucket accepts exact view bytes and Core's buffered stream bytes", async () => {
  const uploads: { bytes: number[]; contentLength: number | undefined }[] = [];
  const bucket = adaptTakoformV2ObjectBucket({
    head: async () => null,
    get: async () => null,
    put: async (_key, body, options) => {
      if (!(body instanceof ArrayBuffer)) {
        throw new TypeError("The v2 bucket requires an ArrayBuffer here");
      }
      uploads.push({
        bytes: Array.from(new Uint8Array(body)),
        contentLength: options?.contentLength,
      });
      return { etag: "fixture", size: body.byteLength };
    },
    delete: async () => {},
    list: async () => ({ objects: [], truncated: false }),
  });
  const view = Uint8Array.of(42, 17, 91, 7).subarray(1, 3);
  await bucket.put("media", view, { contentLength: 2 });
  await wrapEdgeObjectsAsBucket(bucket).put(
    "stream",
    new ReadableStream({
      start(controller) {
        controller.enqueue(view);
        controller.close();
      },
    }),
  );
  expect(uploads).toEqual([
    { bytes: [17, 91], contentLength: 2 },
    { bytes: [17, 91], contentLength: 2 },
  ]);
});

test("forwards v2 queue bytes and awaits ordered durable settlement", async () => {
  const events: unknown[][] = [];
  let release!: () => void;
  const latch = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const acknowledged = new Promise<void>((resolve) => {
    started = resolve;
  });
  const handle = handleTakoformV2Queue(
    {
      batchId: "batch",
      queue: "yuru-fixture-delivery",
      messages: [
        {
          id: "message",
          timestampMillis: 0,
          attempts: 1,
          body: Uint8Array.of(0, 127, 255),
        },
      ],
      acknowledge: async (id) => {
        events.push(["ack", id]);
        started();
        await latch;
      },
      retry: async () => {
        throw new Error("unexpected single retry");
      },
      acknowledgeAll: async () => {
        throw new Error("unexpected batch acknowledgement");
      },
      retryAll: async (delay) => {
        events.push(["retryAll", delay]);
      },
    },
    async (batch) => {
      expect(batch.batchId).toBe("batch");
      expect(batch.messages[0]?.body).toEqual({
        encoding: "base64",
        data: "AH//",
      });
      batch.messages[0]!.acknowledge();
      batch.retryAll({ delaySeconds: 60 });
    },
  );
  await acknowledged;
  expect(events).toEqual([["ack", "message"]]);
  release();
  await handle;
  expect(events).toEqual([
    ["ack", "message"],
    ["retryAll", 60],
  ]);
});

test("throws a rejected Host settlement so remaining messages stay retryable", async () => {
  await expect(
    handleTakoformV2Queue(
      {
        batchId: "batch",
        queue: "yuru-fixture-delivery-dlq",
        messages: [],
        acknowledge: async () => {},
        retry: async () => {},
        acknowledgeAll: async () => {
          throw new Error("backend_unavailable");
        },
        retryAll: async () => {
          throw new Error("should not run after an unknown result");
        },
      },
      async (batch) => {
        batch.acknowledgeAll();
        batch.retryAll();
      },
    ),
  ).rejects.toThrow("backend_unavailable");
});
