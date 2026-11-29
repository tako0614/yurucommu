import {
  withRequiredBackgroundPublicOrigin,
  type DeliveryDlqMessageV1,
  type DeliveryQueueMessageV1,
  type Env,
  type IQueueBatch,
} from "@takosjp/yurucommu-core/server";
import type { YurucommuRuntimeEnv } from "./yurucommu-worker-bindings.ts";

type DeliveryMessage = DeliveryQueueMessageV1 | DeliveryDlqMessageV1;

/** Prepare an already adapted batch for this Worker's two native consumers. */
export async function prepareYurucommuDeliveryEnv(
  batch: IQueueBatch<DeliveryMessage>,
  bindings: YurucommuRuntimeEnv,
): Promise<YurucommuRuntimeEnv> {
  // Federation delivery has no request to read an origin from. Preserve the
  // core's APP_URL/pinned-origin failure before checking queue identity.
  const env = await withRequiredBackgroundPublicOrigin(bindings as Env);

  // The core acknowledges unknown queues. For either declared consumer, a
  // Host/name projection mismatch must instead leave the batch retryable.
  if (!batch.queue.trim()) {
    throw new Error("Queue invocation has no native identity");
  }
  const configuredDelivery = env.DELIVERY_QUEUE_NAME;
  const configuredDlq = env.DELIVERY_DLQ_NAME;
  if (!configuredDelivery?.trim() || !configuredDlq?.trim()) {
    throw new Error("Delivery and DLQ queue identities must both be declared");
  }
  if (configuredDelivery === configuredDlq) {
    throw new Error("Delivery and DLQ queue identities must be distinct");
  }
  if (batch.queue !== configuredDelivery && batch.queue !== configuredDlq) {
    throw new Error("Unrecognized queue identity: " + batch.queue);
  }
  return env;
}
