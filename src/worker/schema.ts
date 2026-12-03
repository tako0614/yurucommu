import type {
  DeliveryDlqMessageV1,
  DeliveryQueueMessageV1,
  IQueueBatch,
} from "@takosjp/yurucommu-core/server";
import {
  APPLY_BUNDLED_MIGRATIONS_VAR,
  BundledSchemaConfigError,
  createBundledSchemaGate,
  resolveApplyBundledMigrations,
  type BundledD1Migration,
  type D1MigrationDatabase,
} from "./d1-migrations.ts";
import {
  resolveYurucommuRuntimeLane,
  type RuntimeLaneBinding,
} from "./runtime-lane.ts";

type WorkerSchemaBindings = RuntimeLaneBinding & {
  readonly [APPLY_BUNDLED_MIGRATIONS_VAR]?: unknown;
  readonly DB: unknown;
};

type DeliveryMessage = DeliveryQueueMessageV1 | DeliveryDlqMessageV1;

/** The schema policy shared by this Worker's fetch, queue, and cron handlers. */
export function createWorkerSchemaPolicy(
  migrations: readonly BundledD1Migration[],
) {
  const bundledSchema = createBundledSchemaGate(migrations);

  return {
    // Called only after binding validation, so invalid lane/salt still wins
    // before any schema binding effect. Portable Hosts own their own schema.
    async ensure(env: WorkerSchemaBindings): Promise<void> {
      const declared = env[APPLY_BUNDLED_MIGRATIONS_VAR];
      if (!resolveApplyBundledMigrations(declared)) return;
      if (resolveYurucommuRuntimeLane(env) !== "cloudflare") {
        throw new BundledSchemaConfigError(
          APPLY_BUNDLED_MIGRATIONS_VAR +
            "=true requires the cloudflare runtime " +
            "lane; a portable Host applies the schema itself.",
        );
      }
      await bundledSchema.ensure(env.DB as D1MigrationDatabase);
    },

    // 60 s, 4 min, 16 min, then hourly, by the batch's highest attempt.
    retryDelaySeconds(batch: IQueueBatch<DeliveryMessage>): number {
      const attempts = Math.max(
        1,
        ...batch.messages.map((message) => message.attempts || 1),
      );
      return Math.min(3600, 60 * 4 ** (attempts - 1));
    },

    unavailableResponse(): Response {
      // The cause is in the Worker log; SQL errors are not client information.
      return new Response(
        JSON.stringify({
          error: "schema_unavailable",
          message: "The database schema could not be brought up to date yet.",
        }),
        {
          status: 503,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "retry-after": "5",
          },
        },
      );
    },
  };
}
