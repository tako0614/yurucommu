#!/usr/bin/env bun

// yurucommu の唯一の deploy entrypoint です。
//
// 共通の obligation と trigger は takos-control の
// `engineering.policy.json` → `deploy` が正本です。
//
//   bun run deploy -- yurucommu-worker --environment=production --commit=<40-hex>
//
// この surface が publish するのは **Worker の code だけ** です。durable store
// (D1 DB / KV / R2 MEDIA) を変更しません。D1 は必要な 0030–0036 metadata だけ読みます。
// schema 変更は `irreversible` な別の作業で、
// この entrypoint の副作用として起きてはいけないからです。
// ⚠ yurucommu 系の live D1 は `_cf_migrations` 台帳が実態とずれています。
// `wrangler d1 migrations apply` を絶対に走らせないこと。schema 変更は
// 別の reviewed operator 手順です。この script は schema/data を変更しません。

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  decodeReleaseSourceBytes,
  RELEASE_REPOSITORY,
  RELEASE_REPOSITORY_URL,
  reportPublishedReleaseSourceFollowup,
} from "./release-source-followup.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OWNER_GATE = "bun run check";

const W = {
  surface: "yurucommu-worker",
  worker: "yurucommu",
  bundle: "dist/yurucommu-worker.js",
};
const IW = {
  surface: "yurucommu-integration-worker",
  worker: "yurucommu-ga-20261012-0938",
  origin: "https://ga-commu-20261012.yurucommu.com",
};
const IA = {
  surface: "yurucommu-integration-auth",
  worker: IW.worker,
};

const R = {
  surface: "yurucommu-worker-release",
  repository: RELEASE_REPOSITORY,
  ghRepository: `github.com/${RELEASE_REPOSITORY}`,
  bundle: W.bundle,
  manifest: "takosumi-artifact.json",
  checksum: "yurucommu-worker.js.sha256",
  smokeScript: "smoke:release-artifact",
};

const S = {
  surface: "yurucommu-site",
  project: "yurucommu-website",
  productionBranch: "main",
  source: "site",
  publicOrigin: "https://yurucommu.com",
};

const I = {
  surface: "yurucommu-integration",
  origin: "https://ga-commu-20261012.yurucommu.com",
};

const CONTRACT = {
  kind: "takos.deploy-contract@v2",
  surfaces: [
    {
      surface: IA.surface,
      target: `cloudflare-worker:${IA.worker}`,
      covers: [
        "scripts/release-yurucommu-worker.mjs",
        "scripts/post-deploy-smoke.ts",
        "docs/deploy-integration.md",
      ],
      requiresScripts: ["check", "build:worker"],
      requiresTools: ["git", "bun", "node"],
      requiresEnv: [
        "CLOUDFLARE_API_TOKEN",
        "YURUCOMMU_E2E_PASSWORD",
        "YURUCOMMU_WORKER_DEPLOY_TARGET",
      ],
      triggers: ["authority"],
      obligations: {
        "independent-review":
          "requires independent review of the exact source and one-secret mutation boundary before the isolated test-owner credential is reset",
        provenance:
          "requires exactly --environment=integration and --commit=<40-hex>, a clean exact HEAD on freshly fetched origin/main, private digest-pinned exact isolated target/config, bun run check and a bounded raw code snapshot of the active Version",
        "post-conditions":
          "preflight checks the exact active Deployment, APP_URL, AUTH_PASSWORD_HASH and session-salt bindings, all five private isolated resource targets with no extra data-capable binding, latest uploaded Version equal to the active predecessor, full non-code closure and raw Version code; after one AUTH_PASSWORD_HASH secret PUT requires a new sole active Version, unchanged full closure, exact same code bytes, exact isolated production-environment custom-domain record, and successful real password login with final active Deployment and code readback",
        reversal:
          "records the exact predecessor Deployment and Version for reviewed manual reversal; a secret reset cannot recover the prior opaque password hash from this entrypoint",
        "failure-handling":
          "refuses missing or mismatched source, target, code, bindings, or credentials before mutation; after PUT reports POST_AUTH_INDETERMINATE without replay or automatic rollback and never prints password, hash, provider body, or secret-bearing cause",
      },
    },
    {
      surface: IW.surface,
      target: `cloudflare-worker:${IW.worker}`,
      covers: [
        "scripts/release-yurucommu-worker.mjs",
        "scripts/post-deploy-smoke.ts",
        "docs/deploy-integration.md",
      ],
      requiresScripts: ["check", "build:worker", "smoke:postdeploy"],
      requiresTools: ["git", "bun", "node"],
      requiresEnv: [
        "CLOUDFLARE_API_TOKEN",
        "YURUCOMMU_E2E_PASSWORD",
        "YURUCOMMU_WORKER_DEPLOY_TARGET",
      ],
      triggers: ["authority"],
      obligations: {
        "independent-review":
          "the exact merged source and code-only publisher require independent review before the operator publishes authentication code",
        provenance:
          "requires exactly --environment=integration and --commit=<40-hex>, a clean exact HEAD contained by freshly fetched origin/main, a private digest-pinned config and exact isolated Worker/domain; runs bun run check and records source commit, bundle digest and config digest in the uploaded Version",
        "post-conditions":
          "reads the exact predecessor, five exact private isolated resource binding targets with no extra data-capable binding, latest uploaded Version equal to the active predecessor before strict latest binding inheritance, D1 schema prerequisites, uploaded Version bytes and complete non-code closure before and after promotion; checks the production-environment Cloudflare custom-domain record for the isolated hostname and Worker; an authenticated real-request smoke creates and reads one retained test post and reads both unread count endpoints three times with valid non-429 responses before final Version/Deployment/code readback. Separate provider evidence is needed to prove zero KV writes",
        reversal:
          "records the exact predecessor Deployment and Version for manual reversal after authoritative concurrency readback; never automatically rolls back",
        "failure-handling":
          "refuses target/config/source/credential/readback mismatch before upload, reports post-upload uncertainty by phase, never retries an uncertain write, and never mutates schema, bindings, secrets, domain, or durable data except the explicitly retained smoke post",
      },
    },
    {
      surface: I.surface,
      target: `cloudflare-worker:${I.origin}`,
      covers: [
        "main.tf",
        "release.lock.json",
        "scripts/deploy-integration.mjs",
        "docs/deploy-integration.md",
      ],
      requiresScripts: ["check", "build:worker"],
      requiresTools: ["bun", "node", "tofu"],
      requiresEnv: ["CLOUDFLARE_API_TOKEN", "YURUCOMMU_INTEGRATION_TARGET"],
      triggers: ["authority", "irreversible"],
      obligations: {
        provenance:
          "requires a private exact-account/zone/origin target, the checked-in v2.4.1 release pin, and a private OpenTofu state; each phase checks its own source and plan",
        "independent-review":
          "resource creation, schema mutation, authentication secrets, and public domain attachment require independent review before their separate phase",
        "pre-mutation-proof":
          "resources require empty private state and authoritative absence of the exact names; recover-prefix32 requires the exact published Core prefix schema, ledger, counts, sequence, seed bytes and absent Worker, plus separately reviewed native full-35 proof before the operator starts a one-use phase; activation requires the complete schema ledger and create-only plan; domain attachment requires a collision-free changeset",
        "post-conditions":
          "resources/activate APPLIED means exact create-only OpenTofu plan and private state-address readback only; fresh-schema reads the exact published Core migration ledger; recover-prefix32 writes only the three missing batches, reads every ledger prefix and compares the complete final schema, counts, sequence and seed bytes; domain reads exact hostname/service/zone and public HTTPS response. The operator separately requires authoritative Worker artifact, bindings, queue/cron, and real-user auth/storage/federation/browser smoke before any live integration claim",
        reversal:
          "resource/schema/domain phases never destroy or import existing resources; recover-prefix32 preserves the first 32 migrations and has no rollback or replay; a failed or uncertain suffix write requires authoritative reconciliation and a new reviewed forward-repair decision; later code deployment uses the provider predecessor",
        "failure-handling":
          "fails closed on denied inventory, missing source pin, non-create plan, malformed state, conflicting hostname, or uncertain provider response; no automatic retry, deletion, or rollback",
      },
    },
    {
      surface: W.surface,
      target: `cloudflare-worker:${W.worker}`,
      covers: [
        "wrangler.jsonc",
        "scripts/build-yurucommu-worker.ts",
        "scripts/yurucommu-worker-entry.ts",
        "scripts/yurucommu-worker-bindings.ts",
        "src/worker/runtime-bindings.ts",
        "scripts/post-deploy-smoke.ts",
        "scripts/release-yurucommu-worker.mjs",
        "scripts/media-deletion-schema.mjs",
        "scripts/core-upgrade-schema.mjs",
      ],
      requiresScripts: ["check", "build:worker", "smoke:postdeploy"],
      requiresTools: ["git", "bun", "node", "tofu"],
      requiresEnv: [
        "CLOUDFLARE_API_TOKEN",
        "TAKOSUMI_CAPSULE_OUTPUTS_FILE",
        "YURUCOMMU_E2E_PASSWORD",
        "YURUCOMMU_WORKER_DEPLOY_TARGET",
      ],
      // code だけを差し替えます。直前の Version は manual reversal の候補として
      // 残りますが、read/write の CAS がないためこの surface は自動 rollback しません。
      // durable store の schema を変える作業はこの surface ではなく、別の deliberate な
      // 手順です。
      triggers: ["authority"],
      obligations: {
        "independent-review":
          "before publishing these authentication and publisher-admission changes, requires an independent source review of the exact commit and its regression, native update/restore and CI evidence; the operator records that review and existing secret custody separately. A green check, contract, branch or ledger does not authorize deployment",
        provenance: `requires exactly --environment=production and --commit=<40-hex>; requires a clean HEAD equal to that commit and either freshly pushed main or an exact commit contained by freshly fetched origin/main; uses CLOUDFLARE_API_TOKEN only for provider authentication, reads the operator-private target/config from YURUCOMMU_WORKER_DEPLOY_TARGET as link-free 0600 regular files under 0700 directories outside every discovered Git repository, common directory, and linked worktree, and uses YURUCOMMU_E2E_PASSWORD only for the post-deploy application smoke; runs \`${OWNER_GATE}\` once; and binds the commit, ${W.bundle} sha256, and selected config digest into the uploaded Version annotation`,
        "post-conditions": `before upload requires the provider's exact Version code readback capability, exactly one YURUCOMMU_SESSION_HASH_SALT secret_text binding on the active predecessor Version (metadata presence/type only; no value read or secret provisioning), its exact DB D1 binding and fixed read-only direct D1 API queries for migration 0030 structure and Core 4.1.12 migration 0031–0036 ledger/schema prerequisites in the validated target account; uses the existing API token and refuses denied or malformed results without granting permissions or mutating schema; uses one direct Cloudflare API Version upload and one direct Cloudflare API Deployment write; binds each acknowledgement to the exact Version and Deployment ids; treats resources.script.etag only as an opaque drift marker and compares the full non-code closure with the active predecessor; requires bounded timed raw module content/v2?version=UUID readbacks with exactly one ESM worker.mjs part, byte length and SHA-256 equal to the original ${W.bundle} bytes after upload, immediately before Deployment promotion, and after smoke; re-reads the active Deployment and exact hostname/service/environment custom-domain filters across bounded stable pages; runs \`bun run smoke:postdeploy\` through the public launch URL read from the Capsule outputs file selected by TAKOSUMI_CAPSULE_OUTPUTS_FILE; then requires final route, active Deployment, Version metadata and code byte readbacks before PUBLISHED. The content query follows pinned official Wrangler source; live API compatibility and existing token permission require separate operator evidence`,
        reversal: `reads the pre-upload active Deployment and its exact one-Version 100 percent version set rather than Version-list order; a failed smoke never writes an automatic rollback because Cloudflare exposes no compare-and-swap across the read/write boundary, and instead reports that exact predecessor for manual reversal after an authoritative concurrency readback`,
        "failure-handling":
          "prints provider diagnostics without credentials; missing exact Version code readback capability, missing/invalid active session-salt secret binding, missing, ambiguous or invalid active DB binding, denied D1 access, malformed query result or missing migration 0030–0036 prerequisites fails PRE_UPLOAD_FAILURE before Version upload or Deployment write; unavailable, malformed or changed raw Version code refuses promotion or PUBLISHED at the reached phase; reports POST_UPLOAD_INDETERMINATE, POST_DEPLOY_INDETERMINATE, or POST_CONDITION_INDETERMINATE after the corresponding operation, and never retries an upload or deployment whose acknowledgement was lost",
      },
    },
    {
      surface: R.surface,
      target: `github-release:${R.repository}/v<package-version>`,
      covers: [
        "bun.lock",
        ".well-known/takosumi.json",
        "deploy/takoform/main.tf",
        "main.tf",
        "package.json",
        "CHANGELOG.md",
        "scripts/build-yurucommu-worker.ts",
        "scripts/yurucommu-worker-entry.ts",
        "scripts/smoke-release-worker.mjs",
        "scripts/yurucommu-worker-bindings.ts",
        "src/worker/runtime-bindings.ts",
        "scripts/release-source-followup.mjs",
      ],
      requiresScripts: ["check", "build:worker", R.smokeScript],
      requiresTools: ["git", "bun", "node", "gh"],
      requiresEnv: [],
      triggers: ["published-identity", "authority"],
      obligations: {
        "independent-review":
          "before publishing the authentication-enforcement artifact, requires independent review of the exact commit, required secret custody and regression/native/CI evidence; publication does not authorize any consumer installation or live secret change",
        provenance:
          "refuses a dirty, detached, or unpushed worktree; requires origin to fetch from and push to the canonical github.com repository with one URL each; requires main for publication and rechecks the origin URLs and fresh origin/main parity after the owner gate and candidate smoke; runs `bun run check`; builds and boots the embedded Worker from that exact commit; requires the repository manifest's default deploy/takoform module and sourceBuild-generated Worker/migration assets, plus direct-Cloudflare module release pins, to align with the same tag and artifact digest; records the source commit plus SHA-256 in the release manifest; and projects the exact version's checked-in CHANGELOG.md section into Release notes",
        "post-conditions":
          "derives the prerelease lane from the SemVer suffix and creates prereleases with --prerelease --latest=false; reads the create-only tag and GitHub Release back, requires the tag to resolve to the source commit, isImmutable:true, the exact expected isPrerelease boolean, and exactly three unique expected assets; downloads all three assets, requires their exact SHA-256 digests, and boots the downloaded Worker in workerd with runtime-native DB/KV/MEDIA/queue bindings; after the unchanged PUBLISHED stdout receipt emits a bounded review-only source-follow-up record on stderr from that same call, binding ledger/site suggestions to exact local committed preimages without writing source or consumer pins",
        reversal:
          "the release identity is never replaced or deleted by this entrypoint; consumers remain able to pin the preceding release, and a defect is repaired by publishing a higher version",
        "failure-handling":
          "fails before mutation when the tag or release already exists; after release creation starts it reports an indeterminate publication and requires authoritative tag/release readback before any retry; local source-follow-up read/identity/output failures after PUBLISHED are separate non-secret diagnostics and do not change the completed publication result or authorize a publication retry",
        "no-overwrite": `derives one SemVer tag from package.json, refuses any existing local/remote tag or GitHub Release and rechecks their absence after the owner gate and candidate smoke, reads repos/${R.repository}/immutable-releases immediately before create and requires enabled:true, requires post-readback isImmutable:true, and uses GitHub create-only release publication without update or delete paths`,
      },
    },
    {
      surface: S.surface,
      target: `cloudflare-pages:${S.project}`,
      covers: [S.source, "scripts/release-yurucommu-site.mjs"],
      requiresScripts: ["check:site"],
      requiresTools: ["git", "bun", "wrangler"],
      requiresEnv: [],
      productionBranch: S.productionBranch,
      triggers: [],
      obligations: {
        provenance: `integration accepts the exact worktree (including dirty, non-main work) and production requires a clean main equal to freshly fetched origin/${S.productionBranch}; both run bun run check:site once and record the source commit when available plus the site/index.html digest`,
        "post-conditions": `performs one Wrangler Pages upload to ${S.project}, then GETs the immutable deployment URL; production also GETs ${S.publicOrigin} and requires the uploaded home-page bytes`,
        reversal: `use the Pages provider deployment history to roll back the published deployment, or publish a corrected higher commit through this surface`,
        "failure-handling":
          "reports PRE_UPLOAD_FAILURE before Wrangler is invoked or POST_UPLOAD_INDETERMINATE after upload begins; it never retries or rolls back automatically",
      },
    },
  ],
};

if (process.argv.includes("--contract")) {
  process.stdout.write(`${JSON.stringify(CONTRACT, null, 2)}\n`);
  process.exit(0);
}

const requestedSurface = process.argv[2];
if (
  ![
    W.surface,
    IW.surface,
    IA.surface,
    R.surface,
    S.surface,
    I.surface,
  ].includes(requestedSurface)
) {
  process.stderr.write(
    `usage: bun run deploy -- ${W.surface} --environment=production --commit=<40-hex>\n` +
      `       bun run deploy -- ${IW.surface} --environment=integration --commit=<40-hex>\n` +
      `       bun run deploy -- ${IA.surface} --environment=integration --commit=<40-hex>\n` +
      `       bun run deploy -- ${R.surface} [--dry-run|--execute]\n` +
      `       bun run deploy -- ${S.surface} --environment=integration|production\n` +
      `       bun run deploy -- ${I.surface} --environment=integration --phase=preflight|resources|fresh-schema|recover-prefix32|activate|domain\n`,
  );
  process.exit(1);
}

function die(message, detail = []) {
  process.stderr.write(`deploy blocked: ${message}\n`);
  for (const line of detail) process.stderr.write(`- ${line}\n`);
  process.exit(1);
}
function gitSubprocessEnvironment() {
  const env = {};
  for (const name of [
    "HOME",
    "LANG",
    "LC_ALL",
    "PATH",
    "TERM",
    "TMPDIR",
    "TZ",
  ]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return env;
}
const git = (...a) =>
  execFileSync("git", a, {
    cwd: repo,
    env: gitSubprocessEnvironment(),
    encoding: "utf8",
  }).trim();
const run = (c, a) =>
  execFileSync(c, a, {
    cwd: repo,
    env: c === "git" ? gitSubprocessEnvironment() : process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
const digest = (b) => createHash("sha256").update(b).digest("hex");

function terraformStringDefault(source, variable) {
  return source
    .match(
      new RegExp(`variable\\s+"${variable}"\\s*\\{([\\s\\S]*?)\\n\\}`, "u"),
    )?.[1]
    ?.match(/default\s+=\s+"([^"]*)"/u)?.[1];
}

function requireReleaseIdentity(tag, artifactUrl, bundleDigest) {
  const expectedDigest = `sha256:${bundleDigest}`;
  const failures = [];

  for (const modulePath of ["main.tf"]) {
    const source = readFileSync(resolve(repo, modulePath), "utf8");
    const actual = {
      tag: terraformStringDefault(source, "worker_release_tag"),
      url: terraformStringDefault(source, "worker_bundle_url"),
      digest: terraformStringDefault(source, "worker_bundle_sha256"),
    };
    for (const [field, value, expected] of [
      ["worker_release_tag", actual.tag, tag],
      ["worker_bundle_url", actual.url, artifactUrl],
      ["worker_bundle_sha256", actual.digest, expectedDigest],
    ]) {
      if (value !== expected) {
        failures.push(
          `${modulePath} ${field} is ${value ?? "<missing>"}, expected ${expected}`,
        );
      }
    }
  }

  const repository = JSON.parse(
    readFileSync(resolve(repo, ".well-known/takosumi.json"), "utf8"),
  );
  const install = repository?.install;
  const modules = install?.modules;
  if (
    repository?.apiVersion !== "takosumi.com/v2.4" ||
    repository?.kind !== "Repository"
  ) {
    failures.push(
      ".well-known/takosumi.json has an unexpected repository kind",
    );
  }
  const rootModule = modules?.["."];
  const takoformModule = modules?.["deploy/takoform"];
  const pinInputs = new Map(
    (Array.isArray(rootModule?.inputs) ? rootModule.inputs : []).map(
      (input) => [input?.name, input],
    ),
  );
  for (const name of [
    "worker_release_tag",
    "worker_bundle_url",
    "worker_bundle_sha256",
  ]) {
    if (pinInputs.get(name)?.source?.kind !== "module_default") {
      failures.push(
        `.well-known/takosumi.json root module does not declare ${name} as a module_default pin`,
      );
    }
  }
  const sourceBuildCommands = Array.isArray(
    takoformModule?.sourceBuild?.commands,
  )
    ? takoformModule.sourceBuild.commands.map((command) => command?.argv)
    : undefined;
  if (
    JSON.stringify(sourceBuildCommands) !==
    JSON.stringify([
      ["bun", "install", "--frozen-lockfile"],
      ["bun", "run", "build:worker"],
      ["bun", "scripts/prepare-takoform-v1-source.ts"],
    ])
  ) {
    failures.push(
      "deploy/takoform sourceBuild does not build and prepare the selected source worktree",
    );
  }
  if (
    JSON.stringify(takoformModule?.sourceBuild?.outputs) !==
    JSON.stringify([
      "deploy/takoform/.generated/yurucommu-worker.js",
      "deploy/takoform/migrations/sql",
    ])
  ) {
    failures.push(
      "deploy/takoform sourceBuild does not pin the generated Worker and migration assets",
    );
  }
  const takoformSource = readFileSync(
    resolve(repo, "deploy/takoform/main.tf"),
    "utf8",
  );
  if (
    !takoformSource.includes(
      'worker_bundle_path  = "${path.module}/.generated/yurucommu-worker.js"',
    )
  ) {
    failures.push(
      "deploy/takoform does not consume the Worker prepared from its selected source worktree",
    );
  }

  if (failures.length > 0) {
    die(
      "package, repository manifest module/asset pins, deployment sourceBuild, and built Worker do not identify one release",
      failures,
    );
  }
}

function smokeReleaseArtifact(artifactPath, expectedDigest, publishedTag) {
  process.stdout.write(
    `\n==> bun run ${R.smokeScript} -- ${artifactPath} sha256:${expectedDigest}\n`,
  );
  try {
    const output = run("bun", [
      "run",
      R.smokeScript,
      "--",
      artifactPath,
      `sha256:${expectedDigest}`,
    ]);
    process.stdout.write(output);
  } catch (error) {
    const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    if (publishedTag) {
      die(
        `publication of ${publishedTag} completed but the downloaded Worker failed its runtime-native smoke; inspect the immutable Release before any new-version repair`,
        detail ? detail.split("\n").slice(0, 40) : [],
      );
    }
    die(
      "the candidate Worker failed its runtime-native smoke before publication",
      detail ? detail.split("\n").slice(0, 40) : [],
    );
  }
}

function requireCleanPushedSource(execute) {
  const canonical = [
    RELEASE_REPOSITORY_URL,
    `git@github.com:${R.repository}`,
    `ssh://git@github.com/${R.repository}`,
  ];
  const fetchUrl = run("git", ["remote", "get-url", "--all", "origin"]).replace(
    /\r?\n$/u,
    "",
  );
  const pushUrl = run("git", [
    "remote",
    "get-url",
    "--push",
    "--all",
    "origin",
  ]).replace(/\r?\n$/u, "");
  if (
    ![fetchUrl, pushUrl].every((value) =>
      canonical.some((url) => value === url || value === `${url}.git`),
    )
  ) {
    die(
      `release origin must use exactly one fetch URL and one push URL for ${R.ghRepository}`,
    );
  }
  const dirty = git("status", "--porcelain");
  if (dirty !== "") {
    die(
      "the worktree is not clean; the published bytes must belong to one commit",
      dirty.split("\n").slice(0, 20),
    );
  }
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch === "HEAD") {
    die("release verification requires a branch, found detached HEAD");
  }
  if (execute && branch !== "main") {
    die(`release publication requires main, found ${branch}`);
  }
  const commit = git("rev-parse", "HEAD");
  let upstream;
  try {
    upstream = git(
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    );
  } catch {
    die(`branch ${branch} has no pushed upstream`);
  }
  if (upstream !== `origin/${branch}`) {
    die(`branch ${branch} must track origin/${branch}, found ${upstream}`);
  }
  execFileSync(
    "git",
    [
      "fetch",
      "--quiet",
      "origin",
      `refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ],
    { cwd: repo, env: gitSubprocessEnvironment() },
  );
  const remoteCommit = git("rev-parse", upstream);
  if (commit !== remoteCommit) {
    die(`local ${branch} ${commit} does not equal ${upstream} ${remoteCommit}`);
  }
  return { branch, commit };
}

function requireRepositoryImmutableReleases() {
  const endpoint = `repos/${R.repository}/immutable-releases`;
  let body;
  try {
    body = run("gh", ["api", endpoint, "--hostname", "github.com"]);
  } catch (error) {
    const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    die(
      `cannot read ${endpoint} immediately before release creation; refusing to publish without authoritative immutable-release settings`,
      detail ? detail.split("\n").slice(0, 20) : [],
    );
  }

  let settings;
  try {
    settings = JSON.parse(body);
  } catch (error) {
    die(
      `${endpoint} returned invalid JSON; refusing to publish without authoritative immutable-release settings`,
      [String(error.message)],
    );
  }
  if (settings?.enabled !== true) {
    die(
      `${endpoint} is not enabled (enabled=${String(settings?.enabled)}); refusing to create a mutable Release`,
    );
  }
  process.stdout.write(`${endpoint} enabled:true\n`);
}

function releaseNotes(version, commit) {
  const sections = readFileSync(resolve(repo, "CHANGELOG.md"), "utf8").split(
    /\r?\n(?=## )/u,
  );
  const section = sections.find((value) =>
    value.startsWith(`## ${version} - `),
  );
  if (!section) die(`CHANGELOG.md has no release notes for ${version}`);
  return `Worker release built from ${commit}.\n\n${section.trim()}`;
}

function requireReleaseIdentityAbsent(tag) {
  const localTag = git("tag", "--list", tag);
  if (localTag !== "") die(`local tag ${tag} already exists`);
  const remoteTag = run("git", [
    "ls-remote",
    "--tags",
    "origin",
    `refs/tags/${tag}`,
  ]).trim();
  if (remoteTag !== "") die(`remote tag ${tag} already exists`);
  try {
    run("gh", ["release", "view", tag, "--repo", R.ghRepository]);
    die(`GitHub Release ${tag} already exists`);
  } catch (error) {
    const stderr = String(error.stderr ?? "");
    if (!/release not found|HTTP 404/iu.test(stderr)) {
      die(`cannot prove GitHub Release ${tag} is absent: ${stderr.trim()}`);
    }
  }
}

function publishWorkerRelease() {
  if (
    process.argv.includes("--execute") &&
    process.argv.includes("--dry-run")
  ) {
    die("choose exactly one of --dry-run or --execute");
  }
  const execute = process.argv.includes("--execute");
  const { branch, commit } = requireCleanPushedSource(execute);
  const packageJson = JSON.parse(
    readFileSync(resolve(repo, "package.json"), "utf8"),
  );
  const version = String(packageJson.version ?? "");
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    die(`package.json version ${JSON.stringify(version)} is not SemVer`);
  }
  const tag = `v${version}`;
  const prerelease = version.includes("-");
  const notes = releaseNotes(version, commit);
  requireReleaseIdentityAbsent(tag);

  process.stdout.write(`source ${commit} (${branch})\n`);
  process.stdout.write(`\n==> ${OWNER_GATE}\n`);
  execFileSync("bun", ["run", "check"], { cwd: repo, stdio: "inherit" });

  const bundlePath = resolve(repo, R.bundle);
  if (!existsSync(bundlePath)) die(`${R.bundle} is missing after the build`);
  const bundleBytes = readFileSync(bundlePath);
  const bundleDigest = digest(bundleBytes);
  const assetUrl = `${RELEASE_REPOSITORY_URL}/releases/download/${tag}/yurucommu-worker.js`;
  const manifestUrl = `${RELEASE_REPOSITORY_URL}/releases/download/${tag}/${R.manifest}`;
  requireReleaseIdentity(tag, assetUrl, bundleDigest);
  const manifest = {
    kind: "takosumi.worker-artifact@v1",
    app: "yurucommu",
    commit,
    ref: tag,
    releaseTag: tag,
    artifact: {
      filename: "yurucommu-worker.js",
      url: assetUrl,
      sha256: bundleDigest,
      sha256Prefixed: `sha256:${bundleDigest}`,
      contentType: "application/javascript",
    },
    manifestUrl,
  };

  const releaseDir = mkdtempSync(resolve(tmpdir(), "yurucommu-release-"));
  const artifactPath = resolve(releaseDir, "yurucommu-worker.js");
  const manifestPath = resolve(releaseDir, R.manifest);
  const checksumPath = resolve(releaseDir, R.checksum);
  copyFileSync(bundlePath, artifactPath);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(checksumPath, `${bundleDigest}  yurucommu-worker.js\n`);
  const expectedDigests = {
    "yurucommu-worker.js": bundleDigest,
    [R.manifest]: digest(readFileSync(manifestPath)),
    [R.checksum]: digest(readFileSync(checksumPath)),
  };

  smokeReleaseArtifact(artifactPath, bundleDigest);
  process.stdout.write(`candidate ${tag} ${R.bundle} sha256:${bundleDigest}\n`);
  if (!execute) {
    process.stdout.write(
      `${JSON.stringify(
        {
          kind: "takos.deploy-result@v1",
          surface: R.surface,
          target: `github-release:${R.repository}/${tag}`,
          commit,
          tag,
          sourceIdentity: "PACKAGE_REPOSITORY_MODULE_ARTIFACT_ALIGNED",
          assetDigests: expectedDigests,
          status: "DRY_RUN_VERIFIED",
        },
        null,
        2,
      )}\n`,
    );
    rmSync(releaseDir, { recursive: true, force: true });
    return;
  }

  process.stdout.write(`\n==> create-only GitHub Release ${tag}\n`);
  const finalSource = requireCleanPushedSource(true);
  if (finalSource.commit !== commit) {
    die(
      `release source changed from ${commit} to ${finalSource.commit} during verification`,
    );
  }
  requireReleaseIdentityAbsent(tag);
  requireRepositoryImmutableReleases();
  try {
    const output = run("gh", [
      "release",
      "create",
      tag,
      artifactPath,
      manifestPath,
      checksumPath,
      "--repo",
      R.ghRepository,
      "--target",
      commit,
      "--title",
      `Yurucommu ${tag}`,
      "--notes",
      notes,
      ...(prerelease ? ["--prerelease", "--latest=false"] : []),
    ]);
    process.stdout.write(output);
  } catch (error) {
    process.stderr.write(`${error.stdout ?? ""}${error.stderr ?? ""}\n`);
    die(
      `publication of ${tag} started but did not complete cleanly; inspect the remote tag and Release before retrying`,
    );
  }

  const publishedTag = run("git", [
    "ls-remote",
    "--tags",
    "origin",
    `refs/tags/${tag}`,
  ])
    .trim()
    .split(/\s+/u)[0];
  if (publishedTag !== commit) {
    die(
      `published tag ${tag} resolves to ${publishedTag || "<missing>"}, expected ${commit}`,
    );
  }
  const release = JSON.parse(
    run("gh", [
      "release",
      "view",
      tag,
      "--repo",
      R.ghRepository,
      "--json",
      "isDraft,isPrerelease,isImmutable,tagName,url,assets",
    ]),
  );
  if (release.url !== `${RELEASE_REPOSITORY_URL}/releases/tag/${tag}`) {
    die(
      `POST_PUBLICATION_INDETERMINATE: published Release ${tag} does not name the canonical repository; inspect the immutable Release before any forward repair`,
    );
  }
  if (
    release.isDraft ||
    release.isPrerelease !== prerelease ||
    release.isImmutable !== true ||
    release.tagName !== tag
  ) {
    die(
      `published Release ${tag} has unexpected state (isImmutable=${String(release.isImmutable)}, isPrerelease=${String(release.isPrerelease)}, expectedPrerelease=${prerelease})`,
    );
  }
  const expectedNames = Object.keys(expectedDigests);
  if (
    !Array.isArray(release.assets) ||
    release.assets.length !== expectedNames.length ||
    release.assets.some(
      (asset) =>
        !asset ||
        typeof asset.name !== "string" ||
        !Object.hasOwn(expectedDigests, asset.name),
    ) ||
    new Set(release.assets.map((asset) => asset.name)).size !==
      expectedNames.length
  ) {
    die(
      `POST_PUBLICATION_INDETERMINATE: published Release ${tag} has an unexpected asset inventory; inspect the immutable Release before any forward repair`,
    );
  }
  const remoteAssets = new Map(
    release.assets.map((asset) => [asset.name, asset.digest]),
  );
  for (const [name, expected] of Object.entries(expectedDigests)) {
    if (remoteAssets.get(name) !== `sha256:${expected}`) {
      die(
        `published asset ${name} digest ${remoteAssets.get(name) ?? "<missing>"} does not equal sha256:${expected}`,
      );
    }
  }

  const downloadDir = resolve(releaseDir, "readback");
  mkdirSync(downloadDir);
  run("gh", [
    "release",
    "download",
    tag,
    "--repo",
    R.ghRepository,
    "--dir",
    downloadDir,
  ]);
  for (const [name, expected] of Object.entries(expectedDigests)) {
    const actual = digest(readFileSync(resolve(downloadDir, name)));
    if (actual !== expected) {
      die(
        `downloaded asset ${name} digest ${actual} does not equal ${expected}`,
      );
    }
  }
  smokeReleaseArtifact(
    resolve(downloadDir, "yurucommu-worker.js"),
    bundleDigest,
    tag,
  );

  const published = {
    kind: "takos.deploy-result@v1",
    surface: R.surface,
    target: `github-release:${R.repository}/${tag}`,
    commit,
    tag,
    sourceIdentity: "PACKAGE_REPOSITORY_MODULE_ARTIFACT_ALIGNED",
    releaseUrl: release.url,
    assetDigests: expectedDigests,
    postConditions: "EXACT_RELEASE_READBACK_AND_RUNTIME_NATIVE_SMOKE",
    status: "PUBLISHED",
  };
  process.stdout.write(`\n${JSON.stringify(published, null, 2)}\n`);
  // Only this completed call supplies the result: no receipt-file/CLI ingress.
  // Local follow-up failure must not change PUBLISHED or invite a new publish.
  reportPublishedReleaseSourceFollowup(
    published,
    () => {
      const localGit = (args) =>
        execFileSync("git", args, {
          cwd: repo,
          env: gitSubprocessEnvironment(),
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 1024 * 1024,
        });
      const sourceCommit = decodeReleaseSourceBytes(
        localGit(["rev-parse", "HEAD"]),
      ).trim();
      const at = (path) =>
        decodeReleaseSourceBytes(localGit(["show", `${sourceCommit}:${path}`]));
      const main = at("main.tf");
      return {
        commit: sourceCommit,
        version: JSON.parse(at("package.json")).version,
        workerReleaseTag: terraformStringDefault(main, "worker_release_tag"),
        workerBundleUrl: terraformStringDefault(main, "worker_bundle_url"),
        workerBundleSha256: terraformStringDefault(
          main,
          "worker_bundle_sha256",
        ),
        modulePath: JSON.parse(at(".well-known/tcs.json")).modulePath,
        ledger: at("release.lock.json"),
        site: at("site/index.html"),
        siteSource: at("site-src/index.html"),
      };
    },
    (followup) => {
      const bytes = Buffer.from(`\n${JSON.stringify(followup)}\n`);
      if (writeSync(2, bytes) !== bytes.length) {
        throw new Error("source follow-up diagnostic was incomplete");
      }
    },
  );
  rmSync(releaseDir, { recursive: true, force: true });
}

if (requestedSurface === I.surface) {
  const { deployIntegration } = await import("./deploy-integration.mjs");
  try {
    process.stdout.write(
      `${JSON.stringify(await deployIntegration(process.argv.slice(3)), null, 2)}\n`,
    );
  } catch (error) {
    die(
      `integration ${error.phase ?? "PRE_MUTATION_FAILURE"}: ${error.message}`,
    );
  }
  process.exit(0);
}

if (requestedSurface === R.surface) {
  publishWorkerRelease();
  process.exit(0);
}

if (requestedSurface === S.surface) {
  const args = process.argv.slice(3);
  if (
    args.length !== 1 ||
    !/^--environment=(?:integration|production)$/u.test(args[0])
  ) {
    die(
      `${S.surface} requires exactly one --environment=integration|production flag`,
    );
  }
  const environment = args[0].slice("--environment=".length);
  const { deployYurucommuSite, reportYurucommuSiteReleaseFailure } =
    await import("./release-yurucommu-site.mjs");
  try {
    await deployYurucommuSite({ environment });
  } catch (error) {
    reportYurucommuSiteReleaseFailure(error);
    process.exit(1);
  }
  process.exit(0);
}

const workerArgs = process.argv.slice(3);
const environmentArgument = workerArgs.find((argument) =>
  argument.startsWith("--environment="),
);
const commitArgument = workerArgs.find((argument) =>
  argument.startsWith("--commit="),
);
const workerEnvironment =
  requestedSurface === IW.surface || requestedSurface === IA.surface
    ? "integration"
    : "production";
if (
  workerArgs.length !== 2 ||
  environmentArgument !== `--environment=${workerEnvironment}` ||
  !/^--commit=[0-9a-f]{40}$/u.test(commitArgument ?? "") ||
  new Set(workerArgs).size !== 2
) {
  die(
    `${requestedSurface} requires exactly --environment=${workerEnvironment} and --commit=<40-hex>`,
  );
}

const {
  deployYurucommuWorker,
  loadYurucommuWorkerTarget,
  reportYurucommuWorkerReleaseFailure,
  resetYurucommuIntegrationAuth,
} = await import("./release-yurucommu-worker.mjs");
try {
  const target = loadYurucommuWorkerTarget({
    environment: workerEnvironment,
    path: process.env.YURUCOMMU_WORKER_DEPLOY_TARGET,
    repo,
  });
  const result =
    requestedSurface === IA.surface
      ? await resetYurucommuIntegrationAuth({
          commit: commitArgument.slice("--commit=".length),
          target,
        })
      : await deployYurucommuWorker({
          environment: workerEnvironment,
          commit: commitArgument.slice("--commit=".length),
          target,
        });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  reportYurucommuWorkerReleaseFailure(error);
  process.exit(1);
}
