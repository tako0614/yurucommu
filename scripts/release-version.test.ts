import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

const [
  packageSource,
  moduleSource,
  takoformModuleSource,
  repositorySource,
  releaseLockSource,
  siteSource,
  ciSource,
  changelogSource,
] = await Promise.all([
  readFile(new URL("../package.json", import.meta.url), "utf8"),
  readFile(new URL("../main.tf", import.meta.url), "utf8"),
  readFile(new URL("../deploy/takoform/main.tf", import.meta.url), "utf8"),
  readFile(new URL("../.well-known/takosumi.json", import.meta.url), "utf8"),
  readFile(new URL("../release.lock.json", import.meta.url), "utf8"),
  readFile(new URL("../site/index.html", import.meta.url), "utf8"),
  readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
  readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8"),
]);

const packageJson = JSON.parse(packageSource) as {
  version: string;
  scripts: Record<string, string>;
};
const packageVersion = packageJson.version;
const packageTag = `v${packageVersion}`;
const releaseRepository = "https://github.com/takos-inc/yurucommu";
const historicalRepository = "https://github.com/tako0614/yurucommu";
const repositoryManifest = JSON.parse(repositorySource) as {
  apiVersion: string;
  kind: string;
  install: {
    modules: Record<
      string,
      {
        inputs?: Array<{ name: string; source?: { kind?: string } }>;
        sourceBuild?: {
          commands?: Array<{ argv: string[] }>;
          outputs?: string[];
        };
      }
    >;
  };
};
const releaseLock = JSON.parse(releaseLockSource) as {
  releases: Record<
    string,
    {
      artifact: { filename: string; url: string; sha256: string };
      manifest: { url: string; sha256: string };
      commit: string;
      seededFrom: string;
    }
  >;
};

function deploymentDefault(
  source: string,
  variable: string,
): string | undefined {
  return source
    .match(
      new RegExp(`variable\\s+"${variable}"\\s*\\{([\\s\\S]*?)\\n\\}`, "u"),
    )?.[1]
    ?.match(/default\s+=\s+"([^"]*)"/u)?.[1];
}

const fakeCommit = "1111111111111111111111111111111111111111";

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

type ReleaseScenario = {
  immutableSettings: string;
  readback: string;
  version?: string;
  changelog?: string;
  createFails?: boolean;
  tagAppearsAfterCheck?: boolean;
  mainMovesAfterCheck?: boolean;
  originFetch?: string;
  originPush?: string;
  originPushAfterCheck?: string;
  manifestMutator?: (source: string) => string;
};

async function createReleaseHarness(scenario: ReleaseScenario) {
  const root = await mkdtemp(join(process.cwd(), ".yurucommu-release-guard-"));
  const fakeBin = join(root, "bin");
  const scripts = join(root, "scripts");
  const takoform = join(root, "deploy", "takoform");
  const wellKnown = join(root, ".well-known");
  const dist = join(root, "dist");
  const temp = join(root, "tmp");
  await mkdir(fakeBin, { recursive: true });
  await mkdir(scripts, { recursive: true });
  await mkdir(takoform, { recursive: true });
  await mkdir(wellKnown, { recursive: true });
  await mkdir(dist, { recursive: true });
  await mkdir(temp, { recursive: true });

  const artifact = Buffer.from("test release worker artifact\n");
  const artifactDigest = sha256(artifact);
  const version = scenario.version ?? packageVersion;
  const tag = `v${version}`;
  const artifactUrl = `${releaseRepository}/releases/download/${tag}/yurucommu-worker.js`;
  const manifestUrl = `${releaseRepository}/releases/download/${tag}/takosumi-artifact.json`;
  const manifest = {
    kind: "takosumi.worker-artifact@v1",
    app: "yurucommu",
    commit: fakeCommit,
    ref: tag,
    releaseTag: tag,
    artifact: {
      filename: "yurucommu-worker.js",
      url: artifactUrl,
      sha256: artifactDigest,
      sha256Prefixed: `sha256:${artifactDigest}`,
      contentType: "application/javascript",
    },
    manifestUrl,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const checksumText = `${artifactDigest}  yurucommu-worker.js\n`;
  const artifactPath = join(dist, "yurucommu-worker.js");
  const manifestPath = join(root, "takosumi-artifact.json");
  const checksumPath = join(root, "yurucommu-worker.js.sha256");
  const ghLogPath = join(root, "gh.log");
  const createArgsPath = join(root, "gh-create-args");
  const tagStatePath = join(root, "tag-created");
  const mainMovedPath = join(root, "main-moved");

  const [
    deploySource,
    releaseSourceFollowup,
    packageText,
    repositoryText,
    rootModule,
    takoformModule,
  ] = await Promise.all([
    readFile(new URL("./deploy.mjs", import.meta.url), "utf8"),
    readFile(new URL("./release-source-followup.mjs", import.meta.url)),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../.well-known/takosumi.json", import.meta.url), "utf8"),
    readFile(new URL("../main.tf", import.meta.url), "utf8"),
    readFile(new URL("../deploy/takoform/main.tf", import.meta.url), "utf8"),
  ]);
  const fixtureSourceTag = deploymentDefault(rootModule, "worker_release_tag");
  if (
    !fixtureSourceTag ||
    !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(fixtureSourceTag) ||
    !rootModule.includes(`/releases/download/${fixtureSourceTag}/`)
  ) {
    throw new Error(
      "release harness requires a valid source module release pin",
    );
  }
  const replaceDigest = (source: string) =>
    source.replace(
      /(variable\s+"worker_bundle_sha256"[\s\S]*?default\s+=\s+")sha256:[^"]+/u,
      `$1sha256:${artifactDigest}`,
    );
  await Promise.all([
    writeFile(join(scripts, "deploy.mjs"), deploySource),
    writeFile(
      join(scripts, "release-source-followup.mjs"),
      releaseSourceFollowup,
    ),
    writeFile(
      join(root, "package.json"),
      JSON.stringify({ ...JSON.parse(packageText), version }),
    ),
    writeFile(
      join(root, "CHANGELOG.md"),
      scenario.changelog ??
        `# Changelog\n\n## ${version} - 2026-09-05\n\nFresh-install candidate only; no existing-state migration.\n`,
    ),
    writeFile(
      join(wellKnown, "takosumi.json"),
      scenario.manifestMutator?.(repositoryText) ?? repositoryText,
    ),
    writeFile(
      join(root, "main.tf"),
      replaceDigest(
        rootModule
          .replaceAll(fixtureSourceTag, tag)
          .replace(historicalRepository, releaseRepository),
      ),
    ),
    writeFile(join(takoform, "main.tf"), replaceDigest(takoformModule)),
    writeFile(artifactPath, artifact),
    writeFile(manifestPath, manifestText),
    writeFile(checksumPath, checksumText),
    writeFile(ghLogPath, ""),
    writeFile(createArgsPath, ""),
    writeFile(tagStatePath, ""),
  ]);

  await writeFile(
    join(fakeBin, "git"),
    `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> ${shellQuote(ghLogPath)}
case "$*" in
  "remote get-url --all origin") printf '%s\\n' ${shellQuote(scenario.originFetch ?? `${releaseRepository}.git`)} ;;
  "remote get-url --push --all origin")
    if [ -n ${shellQuote(scenario.originPushAfterCheck ?? "")} ] && grep -Fxq 'run check' ${shellQuote(ghLogPath)}; then
      printf '%s\\n' ${shellQuote(scenario.originPushAfterCheck ?? "")}
    else
      printf '%s\\n' ${shellQuote(scenario.originPush ?? `${releaseRepository}.git`)}
    fi
    ;;
  "status --porcelain") exit 0 ;;
  "rev-parse --abbrev-ref HEAD") printf 'main\\n' ;;
  "rev-parse --abbrev-ref --symbolic-full-name @{upstream}") printf 'origin/main\\n' ;;
  "rev-parse HEAD") printf '%s\\n' '${fakeCommit}' ;;
  "rev-parse origin/main")
    if [ -s ${shellQuote(mainMovedPath)} ]; then
      printf '%s\\n' '${"2".repeat(40)}'
    else
      printf '%s\\n' '${fakeCommit}'
    fi
    ;;
  "tag --list"*) exit 0 ;;
  "ls-remote --tags"*)
    if [ -s ${shellQuote(tagStatePath)} ]; then printf '%s\\trefs/tags/${tag}\\n' '${fakeCommit}'; fi
    exit 0
    ;;
  "fetch"*) exit 0 ;;
  *) exit 0 ;;
esac
`,
  );
  await writeFile(
    join(fakeBin, "bun"),
    `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$FAKE_BUN_LOG"
if [ "$1" = "run" ] && [ "$2" = "check" ]; then
  if [ "$FAKE_TAG_AFTER_CHECK" = "1" ]; then printf '%s' 'created' > "$FAKE_TAG_STATE"; fi
  if [ "$FAKE_MAIN_AFTER_CHECK" = "1" ]; then printf '%s' 'moved' > "$FAKE_MAIN_MOVED_STATE"; fi
fi
exit 0
`,
  );
  await writeFile(
    join(fakeBin, "gh"),
    `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
if [ "$*" = "api repos/takos-inc/yurucommu/immutable-releases --hostname github.com" ]; then
  printf '%s' "$FAKE_GH_IMMUTABLE_SETTINGS"
  exit 0
fi
if [ "$1" = "release" ] && [ "$2" = "view" ]; then
  case " $* " in
    *" --json "*) printf '%s' "$FAKE_GH_READBACK"; exit 0 ;;
    *) printf '%s\\n' 'release not found' >&2; exit 1 ;;
  esac
fi
if [ "$1" = "release" ] && [ "$2" = "create" ]; then
  printf '%s\\0' "$@" > "$FAKE_GH_CREATE_ARGS"
  if [ "\${FAKE_GH_CREATE_FAIL:-0}" = "1" ]; then
    printf '%s\\n' 'simulated release create lost acknowledgement' >&2
    exit 1
  fi
  printf '%s\\n' 'created'
  printf '%s' 'created' > "$FAKE_TAG_STATE"
  exit 0
fi
if [ "$1" = "release" ] && [ "$2" = "download" ]; then
  directory=""
  previous=""
  for argument in "$@"; do
    if [ "$previous" = "--dir" ]; then directory="$argument"; fi
    previous="$argument"
  done
  mkdir -p "$directory"
  cp "$FAKE_ARTIFACT_PATH" "$directory/yurucommu-worker.js"
  cp "$FAKE_MANIFEST_PATH" "$directory/takosumi-artifact.json"
  cp "$FAKE_CHECKSUM_PATH" "$directory/yurucommu-worker.js.sha256"
  exit 0
fi
printf '%s\\n' "unexpected gh command: $*" >&2
exit 1
`,
  );
  await Promise.all(
    ["git", "bun", "gh"].map((name) => chmod(join(fakeBin, name), 0o755)),
  );

  const environment = {
    ...process.env,
    GH_HOST: "other.example.invalid",
    PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
    TMPDIR: temp,
    FAKE_GIT_LOG: ghLogPath,
    FAKE_BUN_LOG: ghLogPath,
    FAKE_GH_LOG: ghLogPath,
    FAKE_GH_CREATE_ARGS: createArgsPath,
    FAKE_GH_IMMUTABLE_SETTINGS: scenario.immutableSettings,
    FAKE_GH_READBACK: scenario.readback,
    FAKE_GH_CREATE_FAIL: scenario.createFails ? "1" : "0",
    FAKE_TAG_STATE: tagStatePath,
    FAKE_MAIN_MOVED_STATE: mainMovedPath,
    FAKE_TAG_AFTER_CHECK: scenario.tagAppearsAfterCheck ? "1" : "0",
    FAKE_MAIN_AFTER_CHECK: scenario.mainMovesAfterCheck ? "1" : "0",
    FAKE_ARTIFACT_PATH: artifactPath,
    FAKE_MANIFEST_PATH: manifestPath,
    FAKE_CHECKSUM_PATH: checksumPath,
  };
  const result = Bun.spawnSync(
    [
      process.execPath,
      join(scripts, "deploy.mjs"),
      "yurucommu-worker-release",
      "--execute",
    ],
    { cwd: root, env: environment, stdout: "pipe", stderr: "pipe" },
  );
  const output = {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    ghLog: await readFile(ghLogPath, "utf8"),
    createArgs: (await readFile(createArgsPath, "utf8"))
      .split("\0")
      .filter(Boolean),
  };
  await rm(root, { recursive: true, force: true });
  return output;
}

describe("release version", () => {
  test("records the stable fresh-install release while retaining authoritative rollback pins", () => {
    expect(packageVersion).toBe("2.5.2");
    expect(changelogSource).toContain("## 2.5.2 - 2026-11-17");
    expect(changelogSource).toContain("## 2.5.1 - 2026-11-17");
    expect(changelogSource).toContain("## 2.5.0 - 2026-11-17");
    expect(changelogSource).toContain("## 2.4.1 - 2026-10-11");
    expect(changelogSource).toContain("## 2.3.0 - 2026-10-03");
    expect(changelogSource).toContain("## 2.2.0 - 2026-09-29");
    expect(changelogSource).toContain("## 2.2.0-rc.3 - 2026-09-06");
    expect(changelogSource).toContain("## 2.2.0-rc.2 - 2026-09-06");
    expect(changelogSource).toContain("## 2.2.0-rc.1 - 2026-09-05");
    expect(changelogSource).toContain(
      "No in-place upgrade or state migration is authorized.",
    );
    expect(changelogSource).toContain("## 2.1.10 - 2026-08-29");
    expect(changelogSource).toContain("## 2.1.9 - 2026-08-29");
    expect(changelogSource).not.toContain("## 2.1.9 - Unreleased");
    expect(releaseLock.releases["v2.1.9"]).toEqual({
      artifact: {
        filename: "yurucommu-worker.js",
        url: "https://github.com/tako0614/yurucommu/releases/download/v2.1.9/yurucommu-worker.js",
        sha256:
          "sha256:bb8d110be44c8d89fae28375ab32ec19833df18e3824fcc505c8b0d2615acb3f",
      },
      manifest: {
        url: "https://github.com/tako0614/yurucommu/releases/download/v2.1.9/takosumi-artifact.json",
        sha256:
          "sha256:cfb97ce40341d0f89a97d1b0231821f291b27b6991748fce9308a0d3b00d655c",
      },
      commit: "a09496f214a8579593b5b99b570fd3ed1d1cdb01",
      seededFrom:
        "owner deploy exact immutable GitHub Release/tag/downloaded asset and checksum readback on 2026-08-29",
    });
    expect(releaseLock.releases["v2.1.10"]).toEqual({
      artifact: {
        filename: "yurucommu-worker.js",
        url: "https://github.com/tako0614/yurucommu/releases/download/v2.1.10/yurucommu-worker.js",
        sha256:
          "sha256:bb8d110be44c8d89fae28375ab32ec19833df18e3824fcc505c8b0d2615acb3f",
      },
      manifest: {
        url: "https://github.com/tako0614/yurucommu/releases/download/v2.1.10/takosumi-artifact.json",
        sha256:
          "sha256:e8c5fc8e07eaf8fd1489431a87c1d3fd797a2dec288e057490642a5c7cade9c6",
      },
      commit: "a17e4f883cb9ba79e6d0650b497d8d97453c698f",
      seededFrom:
        "owner deploy exact immutable GitHub Release/tag/downloaded asset and checksum readback on 2026-08-29",
    });
  });

  test("CI validates the published Provider without building or injecting a stale candidate", () => {
    expect(ciSource).not.toContain("actions/setup-go@");
    expect(ciSource).not.toContain("TAKOFORM_SOURCE_COMMIT");
    expect(ciSource).not.toContain("TAKOFORM_PROVIDER_BINARY");
    expect(ciSource).not.toContain("TAKOFORM_PROVIDER_SHA256");
    expect(ciSource).not.toContain("c08651d9b39d1be34e4b803c3d32fdca82e3653e");
    expect(ciSource).toContain("- run: bun run check");
  });

  test("binds the repository manifest module and asset pins to one package release", () => {
    const release = releaseLock.releases[packageTag];
    const artifactUrl =
      release?.artifact.url ??
      `${releaseRepository}/releases/download/${packageTag}/yurucommu-worker.js`;
    expect(repositoryManifest.apiVersion).toBe("takosumi.com/v2.4");
    expect(repositoryManifest.kind).toBe("Repository");
    const rootModule = repositoryManifest.install.modules["."];
    const managedModule = repositoryManifest.install.modules["deploy/takoform"];
    const pinInputs = new Map(
      rootModule?.inputs?.map((input) => [input.name, input]) ?? [],
    );
    for (const name of [
      "worker_release_tag",
      "worker_bundle_url",
      "worker_bundle_sha256",
    ]) {
      expect(pinInputs.get(name)?.source?.kind).toBe("module_default");
    }
    expect(managedModule?.sourceBuild?.commands).toEqual([
      { argv: ["bun", "install", "--frozen-lockfile"] },
      { argv: ["bun", "run", "build:worker"] },
      { argv: ["bun", "scripts/prepare-takoform-v1-source.ts"] },
    ]);
    expect(managedModule?.sourceBuild?.outputs).toEqual([
      "deploy/takoform/.generated/yurucommu-worker.js",
      "deploy/takoform/migrations/sql",
    ]);
    expect(deploymentDefault(moduleSource, "worker_release_tag")).toBe(
      packageTag,
    );
    expect(deploymentDefault(moduleSource, "worker_bundle_url")).toBe(
      artifactUrl,
    );
    const artifactDigest = deploymentDefault(
      moduleSource,
      "worker_bundle_sha256",
    );
    expect(artifactDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
    if (release) expect(artifactDigest).toBe(release.artifact.sha256);
    expect(takoformModuleSource).not.toContain('variable "worker_release_tag"');
    expect(takoformModuleSource).not.toContain('variable "worker_bundle_url"');
    expect(takoformModuleSource).toContain(
      'worker_bundle_path  = "${path.module}/.generated/yurucommu-worker.js"',
    );
  });

  test("keeps every published release lock entry internally consistent", () => {
    for (const [tag, pin] of Object.entries(releaseLock.releases)) {
      expect(pin.commit).toMatch(/^[a-f0-9]{40}$/u);
      const bases = [releaseRepository, historicalRepository].map(
        (repository) => `${repository}/releases/download/${tag}`,
      );
      const base = bases.find(
        (candidate) => pin.artifact.url === `${candidate}/yurucommu-worker.js`,
      );
      expect(base).toBeDefined();
      expect(pin.artifact.sha256).toMatch(/^sha256:[a-f0-9]{64}$/u);
      expect(pin.manifest.url).toBe(`${base}/takosumi-artifact.json`);
      expect(pin.manifest.sha256).toMatch(/^sha256:[a-f0-9]{64}$/u);
    }
  });

  test("matches the Git tag when the release workflow runs", () => {
    const gitRef = process.env.GITHUB_REF_NAME;
    if (!gitRef?.startsWith("v")) return;

    expect(gitRef).toBe(packageTag);
  });
});

describe("release surface status", () => {
  test("declares exact production authority and Deployment readback for the Worker", () => {
    const result = Bun.spawnSync(["bun", "scripts/deploy.mjs", "--contract"], {
      cwd: new URL("../", import.meta.url).pathname,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    const contract = JSON.parse(result.stdout.toString()) as {
      surfaces: Array<{
        surface: string;
        covers: string[];
        requiresEnv: string[];
        requiresTools: string[];
        triggers: string[];
        obligations: Record<string, string>;
      }>;
    };
    const worker = contract.surfaces.find(
      (surface) => surface.surface === "yurucommu-worker",
    );

    expect(worker?.requiresEnv).toEqual(
      expect.arrayContaining([
        "CLOUDFLARE_API_TOKEN",
        "YURUCOMMU_E2E_PASSWORD",
        "YURUCOMMU_WORKER_DEPLOY_TARGET",
      ]),
    );
    const obligationText = Object.values(worker?.obligations ?? {}).join("\n");
    for (const envName of worker?.requiresEnv ?? []) {
      expect(obligationText).toContain(envName);
    }
    expect(worker?.covers).toContain("scripts/release-yurucommu-worker.mjs");
    expect(worker?.covers).toContain("scripts/media-deletion-schema.mjs");
    expect(worker?.covers).toContain("scripts/yurucommu-worker-bindings.ts");
    expect(worker?.covers).toContain("src/worker/runtime-bindings.ts");
    expect(worker?.covers).toContain("scripts/yurucommu-worker-entry.ts");
    expect(worker?.triggers).toContain("authority");
    expect(worker?.obligations["independent-review"]).toContain("exact commit");
    expect(worker?.requiresTools).not.toContain("wrangler");
    expect(worker?.requiresTools).toContain("tofu");
    expect(worker?.requiresTools).toContain("node");
    expect(worker?.obligations.provenance).toContain(
      "--environment=production",
    );
    expect(worker?.obligations.provenance).toContain("--commit=<40-hex>");
    expect(worker?.obligations.provenance).toContain("config digest");
    expect(worker?.obligations.provenance).toContain(
      "discovered Git repository",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "active Deployment",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "non-code closure",
    );
    expect(worker?.obligations["post-conditions"]).toContain("script.etag");
    expect(worker?.obligations["post-conditions"]).toContain(
      "opaque drift marker",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "content/v2?version=UUID",
    );
    expect(worker?.obligations["post-conditions"]).toContain("SHA-256");
    expect(worker?.obligations["post-conditions"]).toContain(
      "immediately before Deployment promotion, and after smoke",
    );
    expect(worker?.obligations["failure-handling"]).toContain(
      "missing exact Version code readback capability",
    );
    expect(worker?.obligations["post-conditions"]).toContain("bounded");
    expect(worker?.obligations["post-conditions"]).toContain(
      "direct Cloudflare API",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "YURUCOMMU_SESSION_HASH_SALT secret_text binding on the active predecessor Version",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "exact DB D1 binding",
    );
    expect(worker?.obligations["post-conditions"]).toContain(
      "fixed read-only direct D1 API queries",
    );
    expect(worker?.obligations["post-conditions"]).toContain("migration 0030");
    expect(worker?.obligations["failure-handling"]).toContain(
      "PRE_UPLOAD_FAILURE before Version upload or Deployment write",
    );
    expect(worker?.obligations.reversal).toContain(
      "pre-upload active Deployment",
    );
    expect(worker?.obligations.reversal).toContain("automatic rollback");
    expect(worker?.obligations["failure-handling"]).toContain("never retries");
  });

  test("requires an explicit production environment and selected commit", () => {
    const result = Bun.spawnSync(
      ["bun", "scripts/deploy.mjs", "yurucommu-worker"],
      {
        cwd: new URL("../", import.meta.url).pathname,
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("--environment=production");
    expect(result.stderr.toString()).toContain("--commit=<40-hex>");
  });

  test("scrubs deploy and private-path credentials from the deploy wrapper's git subprocess", async () => {
    const root = await mkdtemp(join(process.cwd(), ".yurucommu-git-env-"));
    const fakeBin = join(root, "bin");
    await mkdir(fakeBin, { recursive: true });
    const capturePath = join(root, "git-env.txt");
    await writeFile(
      join(fakeBin, "git"),
      `#!/bin/sh\n/usr/bin/env > ${JSON.stringify(capturePath)}\nexit 1\n`,
      { mode: 0o700 },
    );
    await chmod(join(fakeBin, "git"), 0o700);
    const environment = {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
      CLOUDFLARE_API_TOKEN: "token-presence-only",
      YURUCOMMU_E2E_PASSWORD: "password-presence-only",
      YURUCOMMU_WORKER_DEPLOY_TARGET: "/private/target-presence-only.json",
      YURUCOMMU_WRANGLER_CONFIG: "/private/config-presence-only.json",
    };
    try {
      Bun.spawnSync(
        ["bun", "scripts/deploy.mjs", "yurucommu-worker-release", "--dry-run"],
        {
          cwd: new URL("../", import.meta.url).pathname,
          env: environment,
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const captured = await readFile(capturePath, "utf8");
      for (const name of [
        "CLOUDFLARE_API_TOKEN",
        "YURUCOMMU_E2E_PASSWORD",
        "YURUCOMMU_WORKER_DEPLOY_TARGET",
        "YURUCOMMU_WRANGLER_CONFIG",
      ]) {
        expect(captured).not.toContain(`${name}=`);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("declares create-only publication for the managed Worker artifact", () => {
    const result = Bun.spawnSync(["bun", "scripts/deploy.mjs", "--contract"], {
      cwd: new URL("../", import.meta.url).pathname,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    const contract = JSON.parse(result.stdout.toString()) as {
      surfaces: Array<{
        surface: string;
        triggers: string[];
        covers: string[];
        requiresScripts: string[];
        requiresTools: string[];
        obligations: Record<string, string>;
      }>;
    };
    const release = contract.surfaces.find(
      (surface) => surface.surface === "yurucommu-worker-release",
    );

    expect(release?.triggers).toEqual(["published-identity", "authority"]);
    expect(release?.obligations["independent-review"]).toContain(
      "exact commit",
    );
    expect(release?.obligations["no-overwrite"]).toContain("create-only");
    expect(release?.covers).toEqual(
      expect.arrayContaining([
        "bun.lock",
        ".well-known/takosumi.json",
        "main.tf",
        "deploy/takoform/main.tf",
        "scripts/yurucommu-worker-entry.ts",
        "src/worker/runtime-bindings.ts",
      ]),
    );
    expect(release?.obligations.provenance).toContain("unpushed");
    expect(release?.obligations.provenance).toContain(
      "repository manifest's default deploy/takoform module",
    );
    expect(release?.obligations.provenance).toContain("sourceBuild");
    expect(release?.requiresScripts).toContain("smoke:release-artifact");
    expect(release?.requiresTools).toContain("node");
    expect(release?.obligations["post-conditions"]).toContain(
      "downloaded Worker in workerd",
    );
    expect(release?.obligations["post-conditions"]).toContain("runtime-native");
    expect(release?.obligations["post-conditions"]).toContain(
      "isImmutable:true",
    );
    expect(release?.obligations["no-overwrite"]).toContain(
      "immutable-releases",
    );
    expect(release?.obligations["no-overwrite"]).toContain("enabled:true");
    expect(release?.obligations["no-overwrite"]).toContain("isImmutable:true");
  });

  test("keeps the Capsule lifecycle release action separate from legacy aliases", () => {
    for (const script of [
      "release:plan",
      "release:site:plan",
      "deploy:cloudflare",
      "db:migrate:cloudflare",
    ]) {
      expect(packageJson.scripts[script]).toBeUndefined();
    }
    // InstallConfig lifecycle hook: the Takosumi capsule runner invokes this
    // script inside the installed app (e.g. --destroy on uninstall).
    expect(packageJson.scripts["takosumi:release"]).toBe(
      "bun scripts/takosumi-release.ts",
    );
    expect(packageJson.scripts.deploy).toBe("bun scripts/deploy.mjs");
    // Takosumi invokes this owner command from InstallConfig lifecycle actions;
    // it is not an alternate public deploy or immutable-release entrypoint.
    expect(packageJson.scripts["takosumi:release"]).toBe(
      "bun scripts/takosumi-release.ts",
    );
    expect(packageJson.scripts.test).toContain(
      "scripts/takosumi-release.test.ts",
    );
    expect(packageJson.scripts.test).toContain(
      "scripts/release-worker-smoke.test.ts",
    );
    expect(packageJson.scripts.check).toContain(
      "bun run smoke:release-artifact",
    );
    expect(packageJson.scripts["smoke:release-artifact"]).toBe(
      "node scripts/smoke-release-worker.mjs",
    );
    expect(Object.values(packageJson.scripts).join("\n")).not.toContain(
      "scripts/release-safety/",
    );
  });

  test("routes both website CTAs through the Git repository install entrypoint", () => {
    // The CTAs hand Takosumi one exact commit. `scripts/takosumi-install-identity.test.ts`
    // owns the agreement between that commit, the release identity, and the
    // Host support profile; this test owns the link shape and the retired
    // wording, so a literal can never be compared to itself again.
    const installHrefs = [
      ...siteSource.matchAll(
        /href="([^"]*app\.takosumi\.com\/install[^"]*)"/gu,
      ),
    ].map((match) => match[1]);
    expect(installHrefs).toHaveLength(2);
    expect(new Set(installHrefs).size).toBe(1);
    for (const href of installHrefs) {
      const parsed = new URL(href.replaceAll("&amp;", "&"));
      expect([
        `${releaseRepository}.git`,
        `${historicalRepository}.git`,
      ]).toContain(parsed.searchParams.get("git") ?? "");
      expect(parsed.searchParams.has("kind")).toBe(false);
      expect(parsed.searchParams.get("path")).toBe("deploy/takoform");
      expect(parsed.searchParams.get("ref")).toMatch(/^[0-9a-f]{40}$/u);
    }
    expect(siteSource).not.toContain("path=.");
    expect(siteSource).not.toContain(
      "Takosumi から Takoserver への追加は準備中",
    );
  });
});

function readbackPayload(
  isImmutable: boolean | undefined,
  options: {
    version?: string;
    isPrerelease?: boolean;
    assetMode?: "extra" | "duplicate";
  } = {},
): string {
  const artifact = Buffer.from("test release worker artifact\n");
  const artifactDigest = sha256(artifact);
  const version = options.version ?? packageVersion;
  const tag = `v${version}`;
  const artifactUrl = `${releaseRepository}/releases/download/${tag}/yurucommu-worker.js`;
  const manifestUrl = `${releaseRepository}/releases/download/${tag}/takosumi-artifact.json`;
  const manifest = {
    kind: "takosumi.worker-artifact@v1",
    app: "yurucommu",
    commit: fakeCommit,
    ref: tag,
    releaseTag: tag,
    artifact: {
      filename: "yurucommu-worker.js",
      url: artifactUrl,
      sha256: artifactDigest,
      sha256Prefixed: `sha256:${artifactDigest}`,
      contentType: "application/javascript",
    },
    manifestUrl,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const checksumText = `${artifactDigest}  yurucommu-worker.js\n`;
  const assets = [
    { name: "yurucommu-worker.js", digest: `sha256:${artifactDigest}` },
    {
      name: "takosumi-artifact.json",
      digest: `sha256:${sha256(manifestText)}`,
    },
    {
      name: "yurucommu-worker.js.sha256",
      digest: `sha256:${sha256(checksumText)}`,
    },
  ];
  if (options.assetMode === "extra") {
    assets.push({ name: "unexpected.txt", digest: `sha256:${"0".repeat(64)}` });
  } else if (options.assetMode === "duplicate") {
    assets[2] = { ...assets[0] };
  }
  const payload: Record<string, unknown> = {
    isDraft: false,
    isPrerelease: options.isPrerelease ?? version.includes("-"),
    isImmutable,
    tagName: tag,
    url: `${releaseRepository}/releases/tag/${tag}`,
    assets,
  };
  if (isImmutable === undefined) delete payload.isImmutable;
  return JSON.stringify(payload);
}

describe("immutable GitHub release guard", () => {
  test.each([
    ["tag appears", { tagAppearsAfterCheck: true }, "remote tag"],
    ["main moves", { mainMovesAfterCheck: true }, "does not equal origin/main"],
    [
      "push origin changes",
      { originPushAfterCheck: "https://github.com/fixture/yurucommu.git" },
      "release origin must use exactly one fetch URL and one push URL",
    ],
  ] as const)(
    "refuses before release create when %s during candidate verification",
    async (_label, transition, refusal) => {
      const result = await createReleaseHarness({
        immutableSettings: JSON.stringify({ enabled: true }),
        readback: readbackPayload(true),
        ...transition,
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.ghLog).not.toContain("release create");
      expect(result.stdout).not.toContain('"status": "PUBLISHED"');
      expect(result.stderr).toContain(refusal);
    },
  );

  test.each([
    ["former owner", { originFetch: `${historicalRepository}.git` }],
    ["fork", { originFetch: "https://github.com/fixture/yurucommu.git" }],
    ["split push", { originPush: "https://github.com/fixture/yurucommu.git" }],
    [
      "multiple push URLs",
      { originPush: `${releaseRepository}.git\n${releaseRepository}.git` },
    ],
  ] as const)(
    "refuses %s before any remote release check",
    async (_label, origin) => {
      const result = await createReleaseHarness({
        immutableSettings: JSON.stringify({ enabled: true }),
        readback: readbackPayload(true),
        ...origin,
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.ghLog).not.toContain("run check");
      expect(result.ghLog).not.toContain("release view");
      expect(result.ghLog).not.toContain("release create");
      expect(result.stderr).toContain(
        "release origin must use exactly one fetch URL and one push URL",
      );
    },
  );

  test.each(["extra", "duplicate"] as const)(
    "refuses %s Release asset inventory after create without declaring publication complete",
    async (assetMode) => {
      const result = await createReleaseHarness({
        immutableSettings: JSON.stringify({ enabled: true }),
        readback: readbackPayload(true, { assetMode }),
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.ghLog.match(/release create /gu)).toHaveLength(1);
      expect(result.ghLog).not.toContain("release download");
      expect(result.stdout).not.toContain('"status": "PUBLISHED"');
      expect(result.stderr).toContain("POST_PUBLICATION_INDETERMINATE");
      expect(result.stderr).toContain("unexpected asset inventory");
    },
  );

  test("refuses publication without notes for the exact candidate version", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
      changelog: "# Changelog\n\n## 1.0.0 - 2020-01-01\n\nOld release.\n",
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).not.toContain("release create");
    expect(result.stderr).toContain("CHANGELOG.md has no release notes");
  });

  test("publishes a stable version without prerelease flags", async () => {
    const version = "2.2.0";
    const result = await createReleaseHarness({
      version,
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true, { version, isPrerelease: false }),
    });

    expect(result.exitCode).toBe(0);
    expect(result.createArgs.slice(0, 3)).toEqual([
      "release",
      "create",
      "v2.2.0",
    ]);
    expect(result.createArgs).not.toContain("--prerelease");
    expect(result.createArgs).not.toContain("--latest=false");
    expect(result.stdout).toContain('"status": "PUBLISHED"');
  });

  test.each([
    ["2.2.0", true],
    ["2.2.0-rc.3", false],
  ] as const)(
    "rejects %s read back with isPrerelease=%s without retrying create",
    async (version, isPrerelease) => {
      const result = await createReleaseHarness({
        version,
        immutableSettings: JSON.stringify({ enabled: true }),
        readback: readbackPayload(true, { version, isPrerelease }),
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.ghLog.match(/release create /gu)).toHaveLength(1);
      expect(result.stdout).not.toContain('"status": "PUBLISHED"');
      expect(result.stderr).toContain("expectedPrerelease=");
    },
  );

  test("publishes the candidate's checked-in release notes", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
    });

    expect(result.exitCode).toBe(0);
    expect(result.ghLog).toContain(
      "Fresh-install candidate only; no existing-state migration.",
    );
  });

  test("publishes an immutable prerelease without advancing the stable release", async () => {
    const version = "2.2.0-rc.3";
    const result = await createReleaseHarness({
      version,
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true, { version, isPrerelease: true }),
    });

    expect(result.exitCode).toBe(0);
    expect(result.createArgs.slice(0, 3)).toEqual([
      "release",
      "create",
      "v2.2.0-rc.3",
    ]);
    expect(result.createArgs).toContain("--prerelease");
    expect(result.createArgs).toContain("--latest=false");
    expect(result.stdout).toContain('"status": "PUBLISHED"');
  });

  test("does not call release create when the repository setting is disabled", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: false }),
      readback: readbackPayload(true),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).not.toContain("release create");
    expect(result.stderr).toContain("immutable");
  });

  test("does not call release create when the managed module metadata is missing", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
      manifestMutator: (source) =>
        source.replace('"deploy/takoform": {', '"deploy/renamed": {'),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).not.toContain("release create");
    expect(result.stderr).toContain("deploy/takoform sourceBuild");
  });

  test("does not call release create when the manifest asset output pin drifts", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
      manifestMutator: (source) =>
        source.replace(
          '"deploy/takoform/.generated/yurucommu-worker.js"',
          '"deploy/takoform/.generated/unexpected.js"',
        ),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).not.toContain("release create");
    expect(result.stderr).toContain("generated Worker and migration assets");
  });

  test.each([
    ["false", readbackPayload(false)],
    ["missing", readbackPayload(undefined)],
  ])(
    "rejects a post-create Release whose isImmutable is %s without emitting PUBLISHED",
    async (_label, readback) => {
      const result = await createReleaseHarness({
        immutableSettings: JSON.stringify({ enabled: true }),
        readback,
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.ghLog).toContain("release create");
      expect(result.stdout).not.toContain('"status": "PUBLISHED"');
      expect(result.stderr).toContain("isImmutable");
    },
  );

  test("reads the enabled setting immediately before create and preserves immutable create-only publication", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
    });

    const commands = result.ghLog.trim().split("\n");
    const settingRead = commands.findIndex(
      (command) =>
        command ===
        "api repos/takos-inc/yurucommu/immutable-releases --hostname github.com",
    );
    const create = commands.findIndex((command) =>
      command.startsWith("release create "),
    );
    expect(result.exitCode).toBe(0);
    expect(settingRead).toBeGreaterThanOrEqual(0);
    expect(create).toBe(settingRead + 1);
    for (const command of commands.filter((value) =>
      value.startsWith("release "),
    )) {
      expect(command).toContain("--repo github.com/takos-inc/yurucommu");
    }
    expect(result.stdout).toContain('"status": "PUBLISHED"');
    expect(result.stdout).toContain(
      `github-release:takos-inc/yurucommu/${packageTag}`,
    );
  });

  test("retains lost-ack behavior when create fails after the setting read", async () => {
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: readbackPayload(true),
      createFails: true,
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).toContain(
      "api repos/takos-inc/yurucommu/immutable-releases --hostname github.com",
    );
    expect(result.ghLog).toContain("release create");
    expect(result.stdout).not.toContain('"status": "PUBLISHED"');
    expect(result.stderr).toContain(
      `publication of ${packageTag} started but did not complete cleanly`,
    );
  });

  test("withholds PUBLISHED when readback names the former repository", async () => {
    const readback = JSON.parse(readbackPayload(true));
    readback.url = `${historicalRepository}/releases/tag/${packageTag}`;
    const result = await createReleaseHarness({
      immutableSettings: JSON.stringify({ enabled: true }),
      readback: JSON.stringify(readback),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.ghLog).toContain("release create");
    expect(result.ghLog).not.toContain("release download");
    expect(result.stdout).not.toContain('"status": "PUBLISHED"');
    expect(result.stderr).toContain("does not name the canonical repository");
  });
});
