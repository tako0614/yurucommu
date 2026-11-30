# Yurucommu on Takoform Host API v2

This module is an explicit fresh-install candidate for Provider 5.0.0 and the
published Edge Forms. The existing [v1 module](../takoform/README.md), its state,
and its install selectors continue to use Provider 4.1.0. The v2 module follows
the same [product resource contract](../product-resources.json) and requires a
new state and a project name that is free in the selected Host Space.
The module source uses templates until v2 is qualified for the public install
catalog. To evaluate it, copy the two templates to `main.tf` and `outputs.tf`
in a new scratch directory. Copy the `tests/` directory there for local tests.

## Prepare the bytes

From the selected, frozen product checkout, build the v2 Worker and create a
new artifact directory. Supply the final public HTTPS base URL for this immutable
revision. The output directory must be new, with an existing parent directory.

```sh
bun scripts/build-yurucommu-worker.ts --takoform-v2
bun scripts/prepare-takoform-v2-artifacts.ts \
  /path/to/new-artifact-directory https://artifacts.example.invalid/yuru/revision/ \
  > /path/to/yurucommu-v2.tfvars.json
```

The command writes the Worker and its `worker-manifest.json`, ordered SQL and
`schema-manifest.json`, and prints the public `artifacts` module input. It does
not upload anything. The publishing authority must serve those exact bytes
at the listed URLs within the selected Host's permitted artifact origins.
Each manifest and file has its own SHA-256.
The v2 build uses `deploy/takoform-v2/.generated/`, so it can run in the same
checkout as the ordinary Worker build in `dist/`.

## Prepare a private Takosumi QA source

From the same clean, frozen checkout, create an overlay and apply it to a
private copy of the selected commit's tracked source. Start with a new
directory under a private parent. If preparation fails, discard that output
and start with a fresh directory.

```bash
(
  set -euo pipefail
  set -o noclobber
  umask 077
  qa=/path/to/new-qa-directory
  commit=$(git rev-parse HEAD)
  test -z "$(git status --porcelain)"
  mkdir -m 700 "$qa"
  bun scripts/prepare-takoform-v2-qa-source.ts "$qa/overlay" \
    > "$qa/source-inventory.json"
  mkdir -m 700 "$qa/source"
  git archive "$commit" | tar -x -C "$qa/source"
  cp -R "$qa/overlay/." "$qa/source/"
)
```

The inventory records the three overlay paths and their SHA-256 digests. The
private source adds `deploy/takoform-v2` as a selectable module alongside the
three released modules. Select that path and provide the `artifacts` value from
the reviewed artifact inventory or `yurucommu-v2.tfvars.json` at install
review. Keep the source copy private. The selected Host and Accounts owners
supply the endpoint reservation and private inputs described below.

## Artifact publication handoff

For a release handoff, add `--publication-inventory` after the HTTPS directory
argument and save stdout beside the artifact directory. The inventory carries
the exact Form URLs, the same two `artifacts` descriptors, and the complete
ordered file list. Each file gives its relative path, destination HTTPS URL,
media type, byte size, and SHA-256. The payloads precede their manifests so the
release owner can use the same list for publication and byte readback. Pass
only `{ artifacts }` to OpenTofu.

The release owner records the build commit and checks the bytes at their final
URLs in the selected Host's allowed namespace. This v2 handoff is separate
from the existing three-asset Yurucommu Worker Release.

The SQL comes from the locked portable schema. The v2 output omits the two
D1-specific foreign-key deferral statements in migrations 0003 and 0011
because the v2 Migration Application owns the transaction and excludes
`PRAGMA`. The table rebuilds already preserve their referencing rows with
foreign keys enabled. Subsequent schema revisions must preserve the exact
applied v2 paths, digests, and order and may append migrations. Code-only
rollback does not roll back schema.

## Configure the caller

Use a qualified Provider 5 distribution and configure the module from a caller
that has the authoritative `endpoint`, `host_api_root`, `space` and `store_id`,
with one initialized private `store_path` or authorized `intent_store_slot`.
Supply the Host bearer through `TAKOFORM_TOKEN` in the Provider process.
The [Provider's v2 contract](https://github.com/tako0614/terraform-provider-takoform/blob/68d2479f6b32c00e694a954ec5df648d36b4de64/docs/provider-host-api-v2-source.md)
owns those inputs. The v1 `TAKOFORM_TOKEN_FILE` flow is unsupported in Provider
5. Host authorization, journal custody, and Provider publication require
separate evidence.

The selected Host must advertise the exact Forms for all 13 resource types
used by this module. It must support their operations, same-Space reference
permissions, artifact fetch and the WorkerVersion private-input capability.
This product uses the portable SQL, KV, object and queue bindings, plus
`fetch`, `queue` and `scheduled` handlers.

Provide the six names declared by the WorkerVersion through the Provider's
[private inputs](https://github.com/tako0614/terraform-provider-takoform/blob/68d2479f6b32c00e694a954ec5df648d36b4de64/docs/private-input-source-v2.md)
for that exact Space and `worker_version_name`. The encryption key and session
hash salt require durable custody across replacements. The Accounts values
must come from the actual app registration for this installation, including
the client-specific owner subject and the exact registered callback. The
module does not put any of these values in OpenTofu variables, the artifacts
or outputs. A new immutable WorkerVersion requires its private inputs at
creation, even when the values are unchanged.

`launch_url` is the canonical address returned by WorkerEndpoint after a
deployment exists. The endpoint is not inferred from the project name. First
install requires an authoritative way to identify the same endpoint and
register its Accounts callback before sealing the first WorkerVersion.
Neither this module nor Provider 5 derives either of those values. A caller
that has both authorities must supply their result. The first HTTPS request
delivered to the Worker establishes its public origin under the existing
Yurucommu origin policy.

## Verify locally

Use a filesystem mirror with the reviewed Provider 5 binary to run OpenTofu
`init -backend=false`, `validate` and `test` in the scratch directory. The module tests mock the
Provider and cover its schema, UID relationships, the private-input name and
endpoint-derived outputs. `bun test scripts/takoform-v2.test.ts` covers the
artifacts, SQLite projection and native queue adaptation.

These checks establish source compatibility. The selected Host and private
input owners still have to qualify the dedicated login, installation, public
URL, update and removal journey before choosing this module in the Store.
