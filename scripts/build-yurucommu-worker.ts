import { build, stop } from "esbuild";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

import {
  actorCandidateCorePlugin,
  readActorCandidateCoreInput,
  stageActorCandidateCore,
} from "./actor-candidate-core.ts";
import { bundledMigrationsFromSchemaBundle } from "./bundled-d1-migrations.ts";
import { readCheckedSchemaBundle } from "./generate-schema-bundle.ts";
import type { BundledD1Migration } from "./yurucommu-d1-migrations.ts";
import { TAKOFORM_V2_WORKER_PATH } from "./yurucommu-worker-output.ts";

type StaticAsset = {
  contentType: string;
  body: string;
};

const rootDir = new URL("../", import.meta.url);
const distDir = new URL("../dist/", import.meta.url);
const tempEntryFile = new URL(
  "../dist/yurucommu-entry.generated.ts",
  import.meta.url,
);
const outputFile = new URL("../dist/yurucommu-worker.js", import.meta.url);
const takoformV2ClientDir = new URL("./client/", TAKOFORM_V2_WORKER_PATH);
const takoformV2EntryFile = new URL(
  "./yurucommu-entry.generated.ts",
  TAKOFORM_V2_WORKER_PATH,
);
const dispatcherCandidateEntryFile = new URL(
  "../actor-candidate/yurucommu-call-dispatcher.ts",
  import.meta.url,
);
const dispatcherCandidateOutputFile = new URL(
  "../dist/yurucommu-call-dispatcher.js",
  import.meta.url,
);
const actorCandidateProductOutputFile = new URL(
  "../deploy/takoform/actor-candidate/.generated/yurucommu-worker.js",
  import.meta.url,
);
const actorCandidateDispatcherOutputFile = new URL(
  "../deploy/takoform/actor-candidate/.generated/yurucommu-call-dispatcher.js",
  import.meta.url,
);

export type WorkerEntryProfile = "default" | "actor-candidate";

export function resolveWorkerEntryProfile(
  value = process.env.YURUCOMM_WORKER_ENTRY_PROFILE,
): "default" {
  if (value === undefined || value === "default") return "default";
  if (value === "actor-candidate") {
    throw new Error(
      "The normal Worker build cannot use the Actor candidate profile; use bun run build:actor-opentofu-candidate.",
    );
  }
  throw new Error(
    `Unsupported YURUCOMM_WORKER_ENTRY_PROFILE: ${value}. Expected default.`,
  );
}

export function contentTypeFor(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".json")) return "application/json; charset=utf-8";
  // The media type the W3C Web App Manifest spec registers for manifests.
  if (path.endsWith(".webmanifest")) return "application/manifest+json";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".ico")) return "image/x-icon";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".woff2")) return "font/woff2";
  if (path.endsWith(".woff")) return "font/woff";
  if (path.endsWith(".ttf")) return "font/ttf";
  if (path.endsWith(".wasm")) return "application/wasm";
  return "application/octet-stream";
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }
  return btoa(binary);
}

export function shouldEmbedClientAsset(relativePath: string): boolean {
  return (
    relativePath !== "yurucommu-worker.js" &&
    relativePath !== "yurucommu-entry.generated.ts" &&
    !relativePath.startsWith("takoform-v2/") &&
    // A previous explicit D-candidate build may share dist/ with client assets.
    // It must never be served as a public static asset by the normal Worker.
    relativePath !== "yurucommu-call-dispatcher.js"
  );
}

async function collectAssets(
  dir: URL,
  assets: Record<string, StaticAsset>,
  prefix = "",
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  for (const entry of entries) {
    const relativePath = `${prefix}${entry.name}`;
    const url = new URL(entry.name, dir);
    if (entry.isDirectory()) {
      await collectAssets(
        new URL(`${entry.name}/`, dir),
        assets,
        `${relativePath}/`,
      );
      continue;
    }
    if (!entry.isFile() || !shouldEmbedClientAsset(relativePath)) {
      continue;
    }
    const bytes = await readFile(url);
    assets[relativePath] = {
      contentType: contentTypeFor(relativePath),
      body: bytesToBase64(bytes),
    };
  }
}

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn(command, {
    cwd: rootDir.pathname,
    env: { ...process.env, NODE_ENV: "production" },
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await child.exited;
  if (code !== 0) {
    throw new Error(`Command failed: ${command.join(" ")}`);
  }
}

export function createEntrySource(
  assets: Record<string, StaticAsset>,
  profile: WorkerEntryProfile = "default",
  migrations: readonly BundledD1Migration[] = [],
  takoformV2 = false,
): string {
  const actorBindingTypes =
    profile === "actor-candidate"
      ? `import type { Env } from "@takosjp/yurucommu-core/server";
import type { YurucommuWorkerBindings } from "../scripts/yurucommu-worker-bindings.ts";
type ActorBindings = YurucommuWorkerBindings & Pick<Env, "REALTIME_STREAM" | "CALL_SIGNALING">;
`
      : "";
  const actorTypeArgument =
    profile === "actor-candidate" ? "<ActorBindings>" : "";
  const actorExports =
    profile === "actor-candidate"
      ? `\n// Explicit unpublished Actor candidate profile. A separate source-only\n// dispatcher bundle can be built from this product's actor-candidate entry.\n// No Actor namespace, private service, APP_URL, or Host installation is\n// configured here. CallSignalingActor refuses to start until its private\n// CALL_DISPATCHER service is configured.\nexport {\n  CallSignalingActor,\n  RealtimeStreamActor,\n} from "@takosjp/yurucommu-core/server";\n`
      : "";
  // This shim serializes build data and selects the explicit Actor-only type
  // and exports. The imported authored module owns all runtime behavior.
  const scripts = takoformV2 ? "../../../scripts" : "../scripts";
  const entryImport = takoformV2
    ? `import { createTakoformV2WorkerEntry } from "${scripts}/yurucommu-takoform-v2-worker.ts";`
    : 'import { createYurucommuWorkerEntry } from "../scripts/yurucommu-worker-entry.ts";';
  const factory = takoformV2
    ? "createTakoformV2WorkerEntry"
    : `createYurucommuWorkerEntry${actorTypeArgument}`;
  return `${entryImport}
import type { BundledD1Migration } from "${scripts}/yurucommu-d1-migrations.ts";
${actorBindingTypes}
const EMBEDDED_ASSETS = ${JSON.stringify(assets, null, 2)};
const BUNDLED_D1_MIGRATIONS: readonly BundledD1Migration[] = ${JSON.stringify(migrations)};
export default ${factory}(EMBEDDED_ASSETS, BUNDLED_D1_MIGRATIONS);
${actorExports}`;
}

export async function main(takoformV2 = false): Promise<void> {
  resolveWorkerEntryProfile();
  const migrations = bundledMigrationsFromSchemaBundle(
    await readCheckedSchemaBundle(),
  );
  const clientDir = takoformV2 ? takoformV2ClientDir : distDir;
  const entryFile = takoformV2 ? takoformV2EntryFile : tempEntryFile;
  const workerFile = takoformV2 ? TAKOFORM_V2_WORKER_PATH : outputFile;
  if (takoformV2) await rm(workerFile, { force: true });
  await run([
    "bun",
    "run",
    "build:client",
    ...(takoformV2 ? ["--outDir", clientDir.pathname] : []),
  ]);
  const assets: Record<string, StaticAsset> = {};
  await collectAssets(clientDir, assets);
  await writeFile(
    entryFile,
    createEntrySource(assets, "default", migrations, takoformV2),
  );
  try {
    await build({
      entryPoints: [entryFile.pathname],
      outfile: workerFile.pathname,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["workerd", "worker", "browser"],
      external: ["cloudflare:*", "node:*"],
    });
  } finally {
    stop();
    await rm(entryFile).catch(() => undefined);
  }
}

/**
 * Builds C and private D into the isolated source-only OpenTofu candidate.
 * The ordinary `dist/yurucommu-worker.js` and released module are untouched.
 */
export async function buildTakoformActorCandidate(): Promise<void> {
  const packedCore = await stageActorCandidateCore(
    readActorCandidateCoreInput(),
  );
  try {
    await run(["bun", "run", "build:client"]);
    const assets: Record<string, StaticAsset> = {};
    await collectAssets(distDir, assets);
    await writeFile(
      tempEntryFile,
      createEntrySource(assets, "actor-candidate"),
    );
    await mkdir(new URL("./", actorCandidateProductOutputFile), {
      recursive: true,
    });
    await build({
      entryPoints: [tempEntryFile.pathname],
      outfile: actorCandidateProductOutputFile.pathname,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["workerd", "worker", "browser"],
      external: ["cloudflare:*", "node:*"],
      nodePaths: [new URL("../node_modules", import.meta.url).pathname],
      plugins: [actorCandidateCorePlugin(packedCore.root)],
    });
    await buildCallDispatcherCandidate(
      actorCandidateDispatcherOutputFile,
      packedCore.root,
    );
    const productBytes = await readFile(actorCandidateProductOutputFile);
    const dispatcherBytes = await readFile(actorCandidateDispatcherOutputFile);
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    process.stdout.write(
      `Actor candidate build: Core ${packedCore.version} sha256:${packedCore.sha256}; ` +
        `product sha256:${digest(productBytes)}; dispatcher sha256:${digest(dispatcherBytes)}\n`,
    );
  } finally {
    stop();
    await rm(tempEntryFile).catch(() => undefined);
    await packedCore.dispose();
  }
}

/** Bundles only private D; never mutates Host topology. */
export async function buildCallDispatcherCandidate(
  outputFile = dispatcherCandidateOutputFile,
  packedCoreRoot?: string,
): Promise<void> {
  await mkdir(new URL("./", outputFile), { recursive: true });
  await build({
    entryPoints: [dispatcherCandidateEntryFile.pathname],
    outfile: outputFile.pathname,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
    ...(packedCoreRoot
      ? { nodePaths: [new URL("../node_modules", import.meta.url).pathname] }
      : {}),
    ...(packedCoreRoot
      ? { plugins: [actorCandidateCorePlugin(packedCoreRoot)] }
      : {}),
  });
}

if (import.meta.main) {
  try {
    if (process.argv.includes("--actor-opentofu-candidate-only")) {
      await buildTakoformActorCandidate();
    } else if (process.argv.includes("--dispatcher-candidate-only")) {
      await buildCallDispatcherCandidate();
    } else {
      await main(process.argv.includes("--takoform-v2"));
    }
  } finally {
    stop();
  }
}
