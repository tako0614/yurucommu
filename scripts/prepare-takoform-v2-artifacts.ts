import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  bundledMigrationsFromSchemaBundle,
  SCHEMA_BUNDLE_RELATIVE_PATH,
} from "./bundled-d1-migrations.ts";

const ENTRYPOINT = "yurucommu-worker.js";
export const TAKOFORM_V2_WORKER_PATH = new URL(
  "../deploy/takoform-v2/.generated/" + ENTRYPOINT,
  import.meta.url,
);
const SCHEMA_PATH = new URL(
  "../" + SCHEMA_BUNDLE_RELATIVE_PATH,
  import.meta.url,
);
const D1_DEFERRED_FOREIGN_KEY_MIGRATIONS = new Set([
  "0003_activity_remote_object_edges.sql",
  "0011_drop_remote_actor_fks.sql",
]);
const DEFER_FK_STATEMENT = "PRAGMA defer_foreign_keys = TRUE;\n\n";
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const FORM_URLS = {
  worker: "https://edge.forms.takoform.com/forms/WorkerBundle/0.2.0/",
  schema: "https://edge.forms.takoform.com/forms/SQLiteMigrationSet/0.2.0/",
} as const;

function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function takoformV2Migrations(bundle: {
  entries: readonly { name: string; sql: string }[];
}) {
  // Check the names, hashes and order of the original bytes before projection.
  bundledMigrationsFromSchemaBundle(bundle);
  return bundle.entries.map(({ name, sql }) => {
    if (D1_DEFERRED_FOREIGN_KEY_MIGRATIONS.has(name)) {
      // The portable migrations rebuild tables in FK-safe order. Takoform v2
      // owns the transaction and forbids PRAGMA within a migration file.
      if (sql.split(DEFER_FK_STATEMENT).length !== 2) {
        throw new Error("v2 migration source changed: " + name);
      }
      sql = sql.replace(DEFER_FK_STATEMENT, "");
    }
    return { name, sql };
  });
}

function artifactRoot(baseUrl: string): URL {
  const base = new URL(baseUrl);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.href.includes("?") ||
    base.href.includes("#")
  ) {
    throw new Error(
      "expected an HTTPS artifact directory with no credentials, query, or fragment",
    );
  }
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return base;
}

export async function prepareTakoformV2Publication(
  output: string,
  baseUrl: string,
  worker = TAKOFORM_V2_WORKER_PATH,
  schema = SCHEMA_PATH,
) {
  const base = artifactRoot(baseUrl);
  const workerBytes = await readFile(worker);
  if (workerBytes.length === 0 || workerBytes.length > MAX_FILE_BYTES) {
    throw new Error(
      "Worker bundle entrypoint must be between 1 byte and 16 MiB",
    );
  }
  const migrations = takoformV2Migrations(
    JSON.parse(await readFile(schema, "utf8")),
  );
  const migrationSizes = migrations.map(({ sql }) => Buffer.byteLength(sql));
  if (
    migrations.length > 512 ||
    migrationSizes.some((size) => size > MAX_FILE_BYTES) ||
    migrationSizes.reduce((total, size) => total + size, 0) > 8 * MAX_FILE_BYTES
  ) {
    throw new Error("SQL files exceed the SQLiteMigrationSet artifact limits");
  }
  const url = (path: string) => {
    const absolute = new URL(path, base).href;
    if (absolute.length > 8192)
      throw new Error("artifact URL exceeds 8192 bytes");
    return absolute;
  };
  const artifact = (path: string, bytes: string | Uint8Array) => ({
    url: url(path),
    sha256: sha256(bytes),
  });
  const workerManifest = "worker-manifest.json";
  const schemaManifest = "schema-manifest.json";
  const workerFile = {
    path: ENTRYPOINT,
    ...artifact(ENTRYPOINT, workerBytes),
    mediaType: "application/javascript+module",
  };
  const schemaFiles = migrations.map(({ name, sql }) => ({
    path: "migrations/" + name,
    ...artifact("migrations/" + name, sql),
    mediaType: "application/sql",
  }));
  const workerJson =
    JSON.stringify({ entrypoint: ENTRYPOINT, files: [workerFile] }) + "\n";
  const schemaJson = JSON.stringify({ files: schemaFiles }) + "\n";
  if (Buffer.byteLength(schemaJson) > 1024 * 1024) {
    throw new Error("SQLiteMigrationSet manifest exceeds 1 MiB");
  }
  const artifacts = {
    worker: artifact(workerManifest, workerJson),
    schema: artifact(schemaManifest, schemaJson),
  };
  // Publish referenced payloads before the descriptor manifests.
  const files = [
    { ...workerFile, sizeBytes: workerBytes.byteLength },
    ...schemaFiles.map((file, index) => ({
      ...file,
      sizeBytes: migrationSizes[index]!,
    })),
    {
      path: workerManifest,
      ...artifacts.worker,
      mediaType: "application/json",
      sizeBytes: Buffer.byteLength(workerJson),
    },
    {
      path: schemaManifest,
      ...artifacts.schema,
      mediaType: "application/json",
      sizeBytes: Buffer.byteLength(schemaJson),
    },
  ];

  await mkdir(output);
  await mkdir(join(output, "migrations"));
  await writeFile(join(output, ENTRYPOINT), workerBytes);
  for (const { name, sql } of migrations) {
    await writeFile(join(output, "migrations", name), sql);
  }
  await writeFile(join(output, workerManifest), workerJson);
  await writeFile(join(output, schemaManifest), schemaJson);
  return { forms: FORM_URLS, artifacts, files };
}

export async function prepareTakoformV2Artifacts(
  output: string,
  baseUrl: string,
  worker?: URL,
  schema?: URL,
) {
  const { artifacts } = await prepareTakoformV2Publication(
    output,
    baseUrl,
    worker,
    schema,
  );
  return { artifacts };
}

if (import.meta.main) {
  const [output, baseUrl, option, ...extra] = process.argv.slice(2);
  if (
    !output ||
    !baseUrl ||
    extra.length ||
    (option !== undefined && option !== "--publication-inventory")
  ) {
    throw new Error(
      "expected a new output directory, the final HTTPS artifact directory, and optional --publication-inventory",
    );
  }
  const result =
    option === "--publication-inventory"
      ? await prepareTakoformV2Publication(output, baseUrl)
      : await prepareTakoformV2Artifacts(output, baseUrl);
  process.stdout.write(JSON.stringify(result) + "\n");
}
