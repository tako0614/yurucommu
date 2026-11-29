# Yurucommu

Production Workers require a high-entropy `YURUCOMMU_SESSION_HASH_SALT` secret.
The direct OpenTofu adapter requires the sensitive `session_hash_salt` input
when it publishes a Worker and rejects that key in plaintext `env`. Generate
a fresh value securely (for example, `openssl rand -hex 32`) and preserve the
exact existing value on update; changing it can require users to log in again.
Direct managed install's sealed input delivery remains unqualified. The portable
manifest declares a generated-secret binding for fresh installs. Updating an
existing Capsule requires separate platform custody/migration evidence because
a changed generated-secret profile may also regenerate its encryption key.

日本語: [README.md](README.md)

Yurucommu is a self-hostable social network for feeds, stories, profiles,
communities, and direct messages. It supports ActivityPub, the standard that
lets independent social servers exchange follows and posts.

This repository contains the web app and server, a mock API for local
development, a provider-neutral [resource contract](deploy/product-resources.json),
deployment adapters, and the `yurucommu.com` website.

Yurucommu is software each person deploys for their own use, with one human owner
per instance. Subaccounts are that owner's profiles for different purposes;
they do not register additional owners. Communication peers and community
participants are distinct from the instance owner. See the
[single-owner model](docs/product/single-owner.md) for authentication, data
boundaries, first setup and outstanding verification requirements.

## Quick local start

Install [Bun](https://bun.sh/), then run:

```bash
bun install
bun run dev:mock
```

Open <http://localhost:5173>. You can test posts, stories, direct messages,
communities, and notifications without an external server. Mock data stays in
memory and disappears when the process stops.

To start on the signed-out screen:

```bash
YURUCOMMU_MOCK_AUTH=signed-out bun run dev:mock
```

To connect only the web app to an existing Yurucommu API:

```bash
YURUCOMMU_DEV_PROXY_TARGET=http://localhost:8787 bun run dev
```

## Main features

- Feed posts, replies, reactions, and search
- Image and video stories
- Profiles and communities with configurable visibility
- Direct messages with people and communities
- In-app notifications and optional browser push notifications
- ActivityPub delivery to other compatible servers

## Choose where to run it

| Goal                                           | Use                                                | Data location                                |
| ---------------------------------------------- | -------------------------------------------------- | -------------------------------------------- |
| Try the UI                                     | `bun run dev:mock`                                 | Memory; cleared on exit                      |
| Run on Takoserver                              | [`deploy/takoform`](deploy/takoform/README.md)     | Independent Resources provided by Takoserver |
| Install straight onto Cloudflare from Takosumi | [`deploy/cloudflare`](deploy/cloudflare/README.md) | Your D1, R2, Workers KV, and Queues          |
| Self-host on Cloudflare                        | Root `main.tf` or `wrangler.jsonc`                 | D1, R2, Workers KV, and Queues               |

Yurucommu owns the logical resource roles and connection names. The
`deploy/takoform` module maps that same contract to a Takoform host;
`deploy/cloudflare` and the root `main.tf` map it to direct Cloudflare.
`deploy/cloudflare` is the module Takosumi installs through a Cloudflare
connection, and its Worker applies the schema to its own D1 database. The root
`main.tf` publishes a released artifact for manual self-hosting and leaves the
schema to the operator. Takosumi runs either as an
ordinary OpenTofu module; product code does not know which adapter was chosen.

### Install on Takosumi

Pass the Git URL to Takosumi's New app or `/install` screen. The site CTA uses
this same canonical entrypoint:

```text
https://app.takosumi.com/install?git=https%3A%2F%2Fgithub.com%2Ftako0614%2Fyurucommu.git
```

Takosumi scans the OpenTofu tree at one Git revision and derives the real root
modules and each module's Provider requirements. This repository has three
candidates, the root, `deploy/cloudflare`, and `deploy/takoform`, so the install
screen asks which one to run. Choose `deploy/cloudflare` to install with a
Cloudflare connection ([details](deploy/cloudflare/README.md)). There is no separate source-options document. Adjust the ref,
module path, or service name only when needed.

The install destination this repository declares is `deploy/takoform`, named by
[`.well-known/tcs.json`](.well-known/tcs.json) `modulePath` and by the site
install link. The root `main.tf` is the separate direct-Cloudflare adapter, not
a Takoserver install target. `deploy/takoform` pins Takoform Provider `4.1.0`,
so the Host has to declare the FormRefs that release emits; the recorded Host
declaration is
[`deploy/takoform/host-support-profile.json`](deploy/takoform/host-support-profile.json),
and `bun run check` compares that record, the module pin, the release identity,
and the site install ref against each other.

If a Takosumi host lists Yurucommu in its browse screen, that entry enters the
same Git URL and tree scan. The list is a discovery shortcut, not a different
distribution or module authority.

The install screen reads
[`/.well-known/takosumi.json`](.well-known/takosumi.json) from the selected
ref. Its `install.modules` entries can add input, build, service, and interface
assistance only to modules proven to exist by the tree scan; they cannot create,
order, or default candidates. Takosumi still owns cloud credentials, secrets,
the public URL, migrations, and runtime authorization.

Takosumi's Cloudflare profile uses Takosumi Accounts OIDC. The initial install
screen does not accept an initial password or an authenticated push-gateway
token because that path has no sealed input transport. A gateway that needs no
token can still use its URL. Token-authenticated gateways remain a manual
self-hosting concern until sealed install inputs exist. Browser Web Push needs
neither.

1. Pass the Git URL.
2. Let Takosumi sync the source tree and manifest and show what it will create.
3. Review the Plan.
4. Run Apply.
5. Open Yurucommu from the Apps screen.

After installation, the `WorkerEndpoint` created after `WorkerDeployment`
returns the ordinary `launch_url` output. The reviewed v2.4
[`interfaces`](.well-known/takosumi.json)
declaration compiles to an `interface.ui.surface@1` Interface whose `inputs.url`
explicitly references that `launch_url` output. The output alone does not create
an Apps-screen surface; permission to open it remains a separate binding. No layer
guesses a URL from provider-specific resource IDs.

Automation can also read the ordinary `launch_url` and `api_url` OpenTofu
outputs. If the Apps screen has no link, check the Apply result, readiness of
`WorkerDeployment` and `WorkerEndpoint`, `launch_url`, and the installer's access.

See [`deploy/takoform/README.md`](deploy/takoform/README.md) for the resources
declared by the app and the configuration that remains the host's
responsibility.

### Self-host on Cloudflare

The root [`main.tf`](main.tf) is an OpenTofu module that can create the Worker
and its Cloudflare resources.

This compatibility root defaults `enable_cloudflare_resources` and
`enable_cloudflare_worker_script` to `false`; selecting it alone creates no
Worker. Without a managed Worker, an explicit `app_url` remains a reference to
an existing instance, but a subdomain alone cannot produce `launch_url` or
`api_url`. Both outputs are `null` without that explicit URL. Even with a managed
Worker, `enable_workers_dev_subdomain = false` prevents an inferred workers.dev
URL; use `app_url` to reference a custom domain. An unchanged Plan for an existing
configuration with a valid URL still returns it. These are configured URLs, not
evidence of runtime health or reachability.

Its main inputs are:

- the Cloudflare account ID;
- the Worker name and public URL;
- a 64-character hexadecimal encryption key;
- a high-entropy sensitive session salt (`session_hash_salt`); and
- an initial password or OIDC configuration.

Do not write secret values to the repository or plaintext Worker variables.
Pass them through sensitive OpenTofu inputs or Cloudflare Secrets. Review the
database, storage, queues, Worker, and public URL in `tofu plan` before
applying.

An enabled Worker requires `session_hash_salt`, delivered as the
`YURUCOMMU_SESSION_HASH_SALT` Secret with its accepted bytes unchanged. Use a
secure generator for a new instance and preserve the existing value on update.
The Worker refuses an absent/blank salt or the public development fallback;
the direct code-only publisher requires exactly one matching `secret_text`
binding on the active predecessor Version before upload. Metadata verifies its
name and type, not its value or entropy.

The immutable v2.2.0 install contract did not declare this salt. If it is absent
in an existing installation, the code-only publisher cannot add it. The
credential owner must first use a separately reviewed Secret configuration
procedure and verify re-authentication using that installation's password or
OIDC method. Introducing the salt invalidates old session lookups; do not
rewrite/delete sessions to disguise this transition. Preserve the encryption
key, owner, personas and data, and keep the new salt on subsequent updates and
code rollback. Local update/restore qualification does not prove public secret
custody or the platform's sealed-input preservation.

The sensitive root `main.tf` input `auth_password_hash` projects a canonical
PBKDF2 hash or unambiguous bootstrap token into the `AUTH_PASSWORD_HASH` Secret.
Nonblank values retain the string OpenTofu receives. Values considered blank
by HCL or Core are omitted and require complete OIDC configuration. PBKDF2-shaped
values with boundary whitespace are rejected during plan: supply the canonical
hash explicitly so it cannot silently become a bootstrap credential.

The previous adapter removed boundary whitespace. Applying this change with a
padded existing bootstrap input changes the credential. To retain the deployed
credential, explicitly provide the value the previous adapter projected, without
exposing it in logs or public configuration. OpenTofu strings undergo NFC
normalization, so this path cannot guarantee original byte preservation for
arbitrary Unicode tokens. Generate new bootstrap tokens securely using ASCII;
if this string path changes an existing value, use the credential owner's
procedure rather than an implicit rotation.

[`wrangler.jsonc`](wrangler.jsonc) is the direct Worker configuration for
resources that already exist. You must supply real IDs or names for D1, R2, KV,
and the two Queues, together with the authentication Secrets.

Publishing code and changing the database are separate operations. Updating
the Worker does not run SQL migrations. For an existing installation, inspect
the current migration history and prepare backup and recovery steps before
changing the schema.

The v2.4.0 candidate uses Yurucommu Core/API 4.1.13 and 35 SQL migrations,
ending at 0036. It also fixes authenticated Follow failures. To update from the previous 29-migration schema, stop writes and
make a closed backup before applying 0031–0036 and starting the new Worker.
Rolling back only to the old Worker does not restore data after those
migrations. Keep the pre-migration backup for restoring the old schema separate
from the recovery procedure for data after migration. The instance has one
human owner, who is responsible for this backup and recovery; linked profiles
remain that owner's personas. Before code upload to an existing instance, the
read-only schema prerequisite check refuses missing state and never applies
migrations.

## Data and runtime

Yurucommu needs the following roles on every supported host:

| Role            | What it stores or runs                                     | Cloudflare mapping             |
| --------------- | ---------------------------------------------------------- | ------------------------------ |
| SQL database    | Accounts, posts, follows, notifications, and other records | D1                             |
| Object storage  | Images and videos from posts and stories                   | R2                             |
| Key-value store | Sessions, sign-in attempt limits, and rate limits          | Workers KV                     |
| Delivery queues | Asynchronous ActivityPub delivery and retries              | Queues and a dead-letter queue |
| Scheduler       | Removal of expired data                                    | Hourly Cron Trigger            |
| HTTP service    | Web app and API                                            | Worker                         |

`@takosjp/yurucommu-core` owns the database schema. The Takosumi-managed path
pins one self-contained bundle generated from the exact installed and locked
core package, including every SQL body and digest, in
[`deploy/takoform/migrations/schema-bundle.json`](deploy/takoform/migrations/schema-bundle.json),
then asks the selected host to converge the schema as part of the database
resource Apply. The database is not Ready until that finishes. The person
maintaining a Cloudflare self-host owns the equivalent migration history and
recovery procedure.

The web app uses Solid and Vite. `@takosjp/yurucommu-core` supplies the
ActivityPub, authentication, API, and database behavior, while
`@takosjp/yurucommu-api` provides typed client calls.

## Notifications

In-app notifications work without additional infrastructure. Browser Web Push
while the app is closed is optional. Yurucommu does not request browser
permission until a person enables it in Settings.

Browser Web Push needs no extra configuration. The Yurucommu Worker sends
standard Web Push (RFC 8291, RFC 8292) itself. Its VAPID key is derived from
`ENCRYPTION_KEY`, and browsers receive the public key as
`web_push_instance_public_key` from `GET /api/notifications/pushers/config`.
No push gateway and no hand-entered public key are involved. Changing
`ENCRYPTION_KEY` changes the VAPID key, and enabled subscriptions are recreated
with the new key.

Push payloads do not contain post or direct-message content. A notification
opens Yurucommu's notification view, which retrieves the content from the
authenticated API.

A push gateway is used only to reach native app devices, and for browser
subscriptions that an earlier version registered through a gateway and that
have not moved yet. The Cloudflare OpenTofu path configures it with:

| Input                             | Purpose                                                  |
| --------------------------------- | -------------------------------------------------------- |
| `notification_push_gateway_url`   | HTTPS notify endpoint of the push gateway                |
| `notification_push_gateway_token` | Optional Secret when the gateway requires authentication |

The former `notification_push_web_push_public_key` input is gone (core 4.2.0
and later ignore a hand-entered key).

`deploy/takoform` does not put push secrets in state. A managed host that
offers a push gateway must inject its URL at runtime, together with a token
only when the gateway requires one.

## Source follow-up after a distribution release

The owning `bun run deploy -- yurucommu-worker-release --execute` entrypoint keeps
its existing stdout `takos.deploy-result@v1` / `PUBLISHED` receipt after exact tag,
three-asset readback and native smoke. It then emits a separate stderr
`yurucommu.release-source-followup@v1` review proposal for a ledger row and official
install-link refs in authoritative `site-src/index.html` and generated
`site/index.html`. Both must follow the release; generated HTML alone is
insufficient. This is neither publication evidence nor permission to apply;
it never writes source files or consumer pins.

`sourceCommit` identifies the local committed preimage; `published.commit` is the
published revision. Each edit carries its exact preimage SHA-256 and append or
ref-replacement values/counts. Old ledger rows, the TCS module path and legacy
integration pins remain unchanged. Already-followed source returns
`ALREADY_FOLLOWED` with no edits.

Source read, identity or diagnostic-output failures become
`SOURCE_FOLLOWUP_UNAVAILABLE` without reversing publication success. Follow up
through ordinary source review; do not republish to repair metadata. Local Git
reads are limited to 1MiB each and diagnostic JSON to 32KiB. Synchronous stderr I/O
can delay, truncate or lose diagnostics; it does not prove proposal receipt or
source integration. The operator still decides whether to publish.

## Operations and troubleshooting

Run the full repository check before sending a change:

```bash
bun run check
```

It checks formatting, types, OpenTofu, tests, and the Worker build. Use
`bun run build:worker` to check only the Worker. Do not commit the generated
`dist/yurucommu-worker.js`.

The additional browser check uses the Worker from the complete gate and installed Chrome:

```bash
bun run smoke:release-browser -- dist/yurucommu-worker.js
```

Set `BROWSER_SMOKE_CHROME` to select the executable. No browser is downloaded and
the check is never skipped. Artifact, browser and update native smoke run
Miniflare under Node, so `bun run check` also requires Node 22 or newer; CI uses
Node 24.21.0. Bun installs, type-checks, runs the tests and builds.
CI requires the browser check after `check`. Disposable local HTTP
and native bindings qualify actual UI login from an empty DB as one owner,
posts, image attachments, generated Stories and profile images against DB/R2/HTTP
readback. It also checks pending/accepted Follow state in Search against the DB,
using personas belonging to the same owner. Pending display survives searches in
that mounted page; restoring it after reopening needs a shared API state contract.
DM checks distinguish a transport failure before delivery, a lost response after
commit and a server rejection against UI/DB effects. An unconfirmed result warns
that re-sending may duplicate the message.
Public self-deployment, OIDC, concurrent first claim, external
communication and update/recovery need separate evidence.

Check a running server with `GET /healthz`. A partially configured runtime can
still return HTTP 200 with `status: "degraded"`, so inspect both `status` and
`missingBindings`. `GET /readyz` returns 503 when the database, KV, public URL,
encryption key, or authentication method is missing. `GET
/.well-known/social-server` returns client-facing capability information.

### The page opens, but API calls fail

Use `bun run dev:mock` for local development, or verify that
`YURUCOMMU_DEV_PROXY_TARGET` points at the real API. The default API target is
`http://localhost:8787`.

### `healthz` reports missing connections

Verify that the HTTP service has `DB`, `MEDIA`, `KV`, `DELIVERY_QUEUE`, and
`DELIVERY_DLQ`. On Cloudflare, compare the `wrangler.jsonc` bindings with the
real resource IDs and names. On Takosumi, inspect the Apply result and Resource
connections.

### Sign-in fails

Password authentication requires `AUTH_PASSWORD_HASH`, and every setup needs
`ENCRYPTION_KEY`. For OIDC, verify the issuer, client ID, callback URL, and the
subject selected as the initial owner. Never paste secret values into logs or
issues.

### Yurucommu is missing from the Apps screen

A successful Apply is not enough if the `launch_url` from `WorkerEndpoint.url`
is unresolved, the UI surface compiled from the v2.4 `interfaces` declaration
is unresolved, or the current account lacks permission to open it. Inspect the
Endpoint output and Interface instead of constructing a URL from a cloud
resource ID.

### Browser push does not arrive

Check browser permission first. The server side is enabled when
`web_push_instance_public_key` from `GET /api/notifications/pushers/config` is
not empty; when it is empty, the Worker did not receive `ENCRYPTION_KEY`. Web
Push requires HTTPS. For native app notifications, also confirm the gateway URL
and, when the gateway requires authentication, that the Worker received its
token as a Secret.

### Delivery to another server is stalled

Inspect the delivery Queue consumer and the dead-letter queue. Do not retry
indefinitely by hand; first identify the delivery, final error, and retry
count.

Repository maintainers update the existing production Worker through the
single entrypoint:

```bash
YURUCOMMU_WORKER_DEPLOY_TARGET=/absolute/operator-private/production-target.json \
CLOUDFLARE_API_TOKEN='...' \
YURUCOMMU_E2E_PASSWORD='...' \
bun run deploy -- yurucommu-worker \
  --environment=production \
  --commit="$(git rev-parse HEAD)"
```

The operator-private JSON target descriptor contains no secrets. It fixes the
production account, `yurucommu` script, `test.yurucommu.com` custom domain, and
the absolute path and SHA-256 of the realized JSON/JSONC config. The config is
limited to `name`, `account_id`, the selected bundle `main`, `compatibility_date`,
and (when present) runtime flags, limits, or usage model that must match the
authoritative active Version. Vars, bindings, routes, triggers, queues,
migrations, secrets, and assets are authority outside this code-only surface
and are rejected. Existing bindings are inherited strictly from the active
Version and the uploaded Version's full non-code closure is compared with it.
Its kind is `yurucommu.worker-deploy-target@v1`; use the descriptor shape in the
Japanese README and never commit its production values. Keep both the
descriptor and config as mode `0600` regular files in a mode `0700`
operator-private directory outside the repository, its Git common directory,
linked worktrees, and every other discovered Git repository; links and broader
permissions are rejected.

This code-only surface sends exactly one multipart POST to Cloudflare's Version
Upload API, pins every inherited binding to the pre-upload active Version ID,
verifies the source commit / bundle / config annotation and the non-code
Version closure (bindings, vars, compatibility/runtime settings, limits, and
lifecycle fields), and then creates exactly one
Cloudflare Deployment at 100% for that Version. `resources.script.etag` is an
opaque drift marker, not an assumed SHA-256 of the uploaded bytes. Exact Version
code readback is required before upload. After upload, immediately before
Deployment promotion, and after smoke, a bounded timed raw module read must
contain exactly one ESM `worker.mjs` part with the correct `cf-entrypoint`, byte
length and SHA-256 equal to the original bundle. It reads the predecessor from
the pre-upload active Deployment, not Version-list order. After deployment it
re-reads the active Deployment, Version, and exact hostname/service/environment
custom-domain inventory across bounded stable pages, runs the real
request smoke, then re-reads the route, active Deployment, Version metadata and
code bytes before reporting
`PUBLISHED`. A failed smoke is never rolled back automatically: Cloudflare has
no compare-and-swap across the read → write boundary, so the exact predecessor
and observed active Deployment are reported as `INDETERMINATE` for manual
reversal. A lost upload/deploy acknowledgement is `INDETERMINATE` and is never
retried automatically.

The version-specific `content/v2?version=UUID` query and JSON text metadata field
follow pinned official Wrangler 4.107.0 source. Public Content API documentation
does not specify this query, so source/mock/CI evidence is separate from live API
compatibility and the existing token's read permission. No permission is granted;
unavailable or malformed content stops at the phase already reached.

Before upload, the publisher reads the concrete D1 `DB` binding from that exact
active predecessor Version and queries it in the validated target account. A
fixed read-only D1 Query API SELECT checks migration 0030's
`media_blob_deletion_jobs` columns, primary key, and due index, plus the
`yurucommu_migrations` ledger and the specified tables, columns, indexes, and
deletion-reservation guard required by Core/API 4.1.12 for migrations
0031–0036. It also refuses a remaining actor foreign key on the repaired push
notification table. An ambiguous DB, denied access, malformed or write-reporting
response, or missing structure stops with `PRE_UPLOAD_FAILURE` before Version
upload or Deployment write. The check reuses the existing API token, grants no
additional permissions, and never applies migrations. It checks only the named
prerequisite structures; it does not establish the correctness of the full
schema or migration history, or prove live behavior. Do not add a DB binding to
the private code-only config.

It does not run `wrangler deploy`, trigger deployment, D1 migrations, or secret
updates. Route, cron/queue consumer, schema/data, and secret changes remain
separate operations. Inspect all requirements without side effects with
`bun run deploy -- --contract`.
The Worker surface requires `git`, `bun`, `node`, and `tofu` in addition to the
operator-private environment above.

The readback contract follows Cloudflare's primary
[Versions and Deployments](https://developers.cloudflare.com/workers/versions-and-deployments/),
[Version Upload API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/create/),
[Deployments API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/),
and [D1 Query API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)
documentation.

## Repository guide

- [`src/`](src/) — web app
- [`scripts/dev-mock-server.ts`](scripts/dev-mock-server.ts) — local mock API
- [`scripts/build-yurucommu-worker.ts`](scripts/build-yurucommu-worker.ts) — Worker build
- [`scripts/yurucommu-worker-entry.ts`](scripts/yurucommu-worker-entry.ts) — Worker runtime entry
- [`deploy/takoform/`](deploy/takoform/) — definition for Takosumi and other managed hosts
- [`deploy/cloudflare/`](deploy/cloudflare/) — direct Cloudflare install through a Takosumi Cloudflare connection
- [`main.tf`](main.tf) — OpenTofu module for Cloudflare self-hosting
- [`site/`](site/) — static `yurucommu.com` site, help, and protocol documents
- [`site/DEPLOY.md`](site/DEPLOY.md) — website publication guide
