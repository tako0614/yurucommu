mock_provider "takoform" {
  mock_resource "takoform_worker_endpoint" {
    defaults = {
      url = "https://yuru.example.invalid"
    }
  }
}

variables {
  project_name = "yuru-fixture"
  artifacts = {
    worker = {
      url    = "https://artifacts.example.invalid/revision/worker-manifest.json"
      sha256 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    }
    schema = {
      url    = "https://artifacts.example.invalid/revision/schema-manifest.json"
      sha256 = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    }
  }
}

run "fresh_install" {
  command = apply

  assert {
    condition     = output.launch_url == "https://yuru.example.invalid" && output.api_url == "https://yuru.example.invalid/api"
    error_message = "The launch and API URLs must come from this instance's assigned endpoint."
  }

  assert {
    condition     = output.worker_version_name == "yuru-fixture-version-9a7aba00f9395d9b02d3c9f0cb6d2d9a33ed3717cfbbfe4dd4a48ff5e6c13339"
    error_message = "The private-input slot must have the deterministic name for these public inputs."
  }

  assert {
    condition = (
      length(output.takoform_resource_ids) == 15 &&
      output.takoform_resource_ids.worker_endpoint == takoform_worker_endpoint.worker.uid &&
      output.takoform_resource_ids.database == takoform_sqlite_database.database.uid
    )
    error_message = "Resource identity outputs must include each installed resource and use its Host-assigned UID."
  }

  assert {
    condition = (
      takoform_worker_endpoint.worker.spec.worker.resource_uid == takoform_module_worker.worker.uid &&
      one(takoform_worker_deployment.worker.spec.versions).worker_version.resource_uid == takoform_worker_version.worker.uid &&
      one(takoform_worker_deployment.worker.spec.versions).weight == 10000 &&
      takoform_worker_version.worker.spec.bundle.resource_uid == takoform_worker_bundle.worker.uid &&
      one(takoform_worker_version.worker.spec.sqlite_bindings).resource.resource_uid == takoform_sqlite_database.database.uid &&
      takoform_sqlite_migration_application.schema.spec.database.resource_uid == takoform_sqlite_database.database.uid &&
      takoform_sqlite_migration_application.schema.spec.migration_set.resource_uid == takoform_sqlite_migration_set.schema.uid
    )
    error_message = "References must use exact Host-assigned UIDs and deploy the prepared version."
  }

  assert {
    condition = (
      jsondecode(takoform_worker_version.worker.spec.vars_json).DELIVERY_QUEUE_NAME == takoform_at_least_once_queue.delivery.name &&
      jsondecode(takoform_worker_version.worker.spec.vars_json).DELIVERY_DLQ_NAME == takoform_at_least_once_queue.delivery_dlq.name &&
      takoform_queue_consumer.delivery.spec.dead_letter_queue.resource_uid == takoform_at_least_once_queue.delivery_dlq.uid &&
      takoform_queue_consumer.delivery_dlq.spec.queue.resource_uid == takoform_at_least_once_queue.delivery_dlq.uid
    )
    error_message = "The primary and dead-letter batches must reach the same worker under their configured queue names."
  }

  assert {
    condition = toset(takoform_worker_version.worker.spec.required_sensitive_vars) == toset([
      "ENCRYPTION_KEY",
      "YURUCOMMU_SESSION_HASH_SALT",
      "TAKOSUMI_ACCOUNTS_ISSUER_URL",
      "TAKOSUMI_ACCOUNTS_CLIENT_ID",
      "TAKOSUMI_ACCOUNTS_OWNER_SUB",
      "TAKOSUMI_ACCOUNTS_REDIRECT_URI",
    ])
    error_message = "The WorkerVersion declares only the exact application private input names."
  }
}

run "replace_public_artifacts" {
  command = plan

  variables {
    artifacts = {
      worker = {
        url    = "https://artifacts.example.invalid/revision/worker-manifest.json"
        sha256 = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
      }
      schema = {
        url    = "https://artifacts.example.invalid/revision/schema-manifest.json"
        sha256 = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
      }
    }
  }

  assert {
    condition = (
      output.worker_version_name == "yuru-fixture-version-a3f1733a1cf9df71e3b3eb0fc7f321071aa506a2bc47f660f05987a8dc8491c7" &&
      output.worker_name == "yuru-fixture" &&
      output.launch_url == "https://yuru.example.invalid"
    )
    error_message = "Changing immutable artifact identity must select a new private-input name while preserving the worker and endpoint."
  }
}
