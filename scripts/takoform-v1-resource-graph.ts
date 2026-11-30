/** The current Yurucommu Capsule graph. Keep this in lockstep with deploy/takoform. */
export const CURRENT_RESOURCE_GRAPH = [
  {
    address: "takoform_module_worker.worker",
    type: "takoform_module_worker",
    outputKey: "worker",
  },
  {
    address: "takoform_sqlite_database.database",
    type: "takoform_sqlite_database",
    outputKey: "database",
  },
  {
    address: "takoform_sqlite_migration_set.schema",
    type: "takoform_sqlite_migration_set",
    outputKey: "migration_set",
  },
  {
    address: "takoform_sqlite_migration_application.schema",
    type: "takoform_sqlite_migration_application",
    outputKey: "migration_application",
  },
  {
    address: "takoform_edge_kv_namespace.kv",
    type: "takoform_edge_kv_namespace",
    outputKey: "kv",
  },
  {
    address: "takoform_edge_object_bucket.media",
    type: "takoform_edge_object_bucket",
    outputKey: "media",
  },
  {
    address: "takoform_at_least_once_queue.delivery",
    type: "takoform_at_least_once_queue",
    outputKey: "delivery",
  },
  {
    address: "takoform_at_least_once_queue.delivery_dlq",
    type: "takoform_at_least_once_queue",
    outputKey: "delivery_dlq",
  },
  {
    address: "takoform_worker_bundle.worker",
    type: "takoform_worker_bundle",
    outputKey: "worker_bundle",
  },
  {
    address: "takoform_worker_version.worker",
    type: "takoform_worker_version",
    outputKey: "worker_version",
  },
  {
    address: "takoform_worker_deployment.worker",
    type: "takoform_worker_deployment",
    outputKey: "worker_deployment",
  },
  {
    address: "takoform_worker_endpoint.worker",
    type: "takoform_worker_endpoint",
    outputKey: "worker_endpoint",
  },
  {
    address: "takoform_queue_consumer.delivery",
    type: "takoform_queue_consumer",
    outputKey: "delivery_consumer",
  },
  {
    address: "takoform_queue_consumer.delivery_dlq",
    type: "takoform_queue_consumer",
    outputKey: "delivery_dlq_consumer",
  },
  {
    address: "takoform_worker_cron_trigger.retention",
    type: "takoform_worker_cron_trigger",
    outputKey: "retention",
  },
] as const;

export const CURRENT_RESOURCE_TYPES = CURRENT_RESOURCE_GRAPH.map(
  (resource) => resource.type,
);
