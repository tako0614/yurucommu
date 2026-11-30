terraform {
  required_version = ">= 1.7"

  required_providers {
    takoform = {
      source  = "registry.terraform.io/tako0614/takoform"
      version = "= 5.0.0"
    }
  }
}

variable "project_name" {
  description = "Unique resource-name prefix for a new Yurucommu installation in the selected Host Space."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,50}[a-z0-9]$", var.project_name))
    error_message = "project_name must be 3-52 lowercase letters, numbers, or hyphens, starting with a letter and ending with a letter or number."
  }
}

variable "artifacts" {
  description = "Exact HTTPS URLs and SHA-256 digests of the WorkerBundle and SQLiteMigrationSet manifests."
  type = object({
    worker = object({
      url    = string
      sha256 = string
    })
    schema = object({
      url    = string
      sha256 = string
    })
  })
  nullable = false

  validation {
    condition = alltrue([
      for artifact in [var.artifacts.worker, var.artifacts.schema] :
      try(
        length(artifact.url) <= 8192 &&
        can(regex("^https://[^/@?#[:space:]]+(/[^?#[:space:]]*)?$", artifact.url)) &&
        can(regex("^[0-9a-f]{64}$", artifact.sha256)),
        false
      )
    ])
    error_message = "Each artifact must have an absolute HTTPS URL without credentials, query, or fragment and a lowercase SHA-256 digest."
  }
}

locals {
  delivery_queue_name = "${var.project_name}-delivery"
  delivery_dlq_name   = "${var.project_name}-delivery-dlq"

  worker_vars = {
    YURUCOMMU_RUNTIME_LANE = "portable"
    DELIVERY_QUEUE_NAME    = local.delivery_queue_name
    DELIVERY_DLQ_NAME      = local.delivery_dlq_name
  }

  worker_handlers = ["fetch", "queue", "scheduled"]
  worker_private_names = [
    "ENCRYPTION_KEY",
    "YURUCOMMU_SESSION_HASH_SALT",
    "TAKOSUMI_ACCOUNTS_ISSUER_URL",
    "TAKOSUMI_ACCOUNTS_CLIENT_ID",
    "TAKOSUMI_ACCOUNTS_OWNER_SUB",
    "TAKOSUMI_ACCOUNTS_REDIRECT_URI",
  ]
  bindings = {
    sqlite = { DB = "${var.project_name}-db" }
    kv     = { KV = "${var.project_name}-kv" }
    bucket = { MEDIA = "${var.project_name}-media" }
    queue  = { DELIVERY_QUEUE = local.delivery_queue_name, DELIVERY_DLQ = local.delivery_dlq_name }
  }

  worker_bundle_revision = sha256(jsonencode(var.artifacts.worker))
  schema_revision        = sha256(jsonencode(var.artifacts.schema))

  # Name is known before Apply so the caller can supply the exact private input
  # slot. Spec references themselves always use the Host-assigned UIDs.
  worker_version_name = "${var.project_name}-version-${sha256(jsonencode({
    bundle        = local.worker_bundle_revision
    schema        = local.schema_revision
    handlers      = local.worker_handlers
    vars          = local.worker_vars
    private_names = local.worker_private_names
    bindings      = local.bindings
  }))}"
}

resource "takoform_module_worker" "worker" {
  name = var.project_name
}

resource "takoform_sqlite_database" "database" {
  name = local.bindings.sqlite.DB
}

resource "takoform_sqlite_migration_set" "schema" {
  name = "${var.project_name}-schema-${local.schema_revision}"
  spec = {
    artifact = var.artifacts.schema
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "takoform_sqlite_migration_application" "schema" {
  name = "${var.project_name}-apply-${local.schema_revision}"
  spec = {
    database      = { resource_uid = takoform_sqlite_database.database.uid }
    migration_set = { resource_uid = takoform_sqlite_migration_set.schema.uid }
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "takoform_edge_kv_namespace" "kv" {
  name = local.bindings.kv.KV
}

resource "takoform_edge_object_bucket" "media" {
  name = local.bindings.bucket.MEDIA
}

resource "takoform_at_least_once_queue" "delivery" {
  name = local.delivery_queue_name
  spec = {
    message_retention_seconds = 345600
  }
}

resource "takoform_at_least_once_queue" "delivery_dlq" {
  name = local.delivery_dlq_name
  spec = {
    message_retention_seconds = 1209600
  }
}

resource "takoform_worker_bundle" "worker" {
  name = "${var.project_name}-bundle-${local.worker_bundle_revision}"
  spec = {
    artifact = var.artifacts.worker
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "takoform_worker_version" "worker" {
  name = local.worker_version_name
  spec = {
    worker                  = { resource_uid = takoform_module_worker.worker.uid }
    bundle                  = { resource_uid = takoform_worker_bundle.worker.uid }
    handlers                = local.worker_handlers
    vars_json               = jsonencode(local.worker_vars)
    required_sensitive_vars = local.worker_private_names
    sqlite_bindings = [{
      name     = "DB"
      resource = { resource_uid = takoform_sqlite_database.database.uid }
    }]
    kv_bindings = [{
      name     = "KV"
      resource = { resource_uid = takoform_edge_kv_namespace.kv.uid }
    }]
    bucket_bindings = [{
      name     = "MEDIA"
      resource = { resource_uid = takoform_edge_object_bucket.media.uid }
    }]
    queue_producer_bindings = [
      {
        name     = "DELIVERY_QUEUE"
        resource = { resource_uid = takoform_at_least_once_queue.delivery.uid }
      },
      {
        name     = "DELIVERY_DLQ"
        resource = { resource_uid = takoform_at_least_once_queue.delivery_dlq.uid }
      },
    ]
  }

  depends_on = [takoform_sqlite_migration_application.schema]

  lifecycle {
    create_before_destroy = true
  }
}

resource "takoform_worker_deployment" "worker" {
  name = "${var.project_name}-deployment"
  spec = {
    worker = { resource_uid = takoform_module_worker.worker.uid }
    versions = [{
      worker_version = { resource_uid = takoform_worker_version.worker.uid }
      weight         = 10000
    }]
  }
}

resource "takoform_worker_endpoint" "worker" {
  name = "${var.project_name}-endpoint"
  spec = {
    worker = { resource_uid = takoform_module_worker.worker.uid }
  }

  depends_on = [takoform_worker_deployment.worker]
}

resource "takoform_queue_consumer" "delivery" {
  name = "${var.project_name}-delivery-consumer"
  spec = {
    queue                     = { resource_uid = takoform_at_least_once_queue.delivery.uid }
    worker                    = { resource_uid = takoform_module_worker.worker.uid }
    max_batch_size            = 10
    max_batch_timeout_seconds = 1
    max_retries               = 3
    retry_delay_seconds       = 60
    dead_letter_queue         = { resource_uid = takoform_at_least_once_queue.delivery_dlq.uid }
    max_concurrency           = 4
  }

  depends_on = [takoform_worker_deployment.worker]
}

resource "takoform_queue_consumer" "delivery_dlq" {
  name = "${var.project_name}-delivery-dlq-consumer"
  spec = {
    queue                     = { resource_uid = takoform_at_least_once_queue.delivery_dlq.uid }
    worker                    = { resource_uid = takoform_module_worker.worker.uid }
    max_batch_size            = 10
    max_batch_timeout_seconds = 60
    max_retries               = 1
    retry_delay_seconds       = 300
    max_concurrency           = 1
  }

  depends_on = [takoform_worker_deployment.worker]
}

resource "takoform_worker_cron_trigger" "retention" {
  name = "${var.project_name}-retention"
  spec = {
    worker = { resource_uid = takoform_module_worker.worker.uid }
    cron   = "0 * * * *"
  }

  depends_on = [takoform_worker_deployment.worker]
}
