import type { YurucommuPortableBindings } from "./yurucommu-worker-bindings.ts";
import { createYurucommuWorkerEntry } from "./yurucommu-worker-entry.ts";
import {
  adaptTakoformV2ObjectBucket,
  handleTakoformV2Queue,
  type TakoformV2ObjectBucket,
  type TakoformV2QueueBatch,
} from "../src/worker/takoform-v2-bindings.ts";

export { adaptTakoformV2ObjectBucket, handleTakoformV2Queue };
export type { TakoformV2QueueBatch };

type V2Bindings = Omit<YurucommuPortableBindings, "MEDIA"> & {
  readonly MEDIA: TakoformV2ObjectBucket;
};

function adaptBindings(env: V2Bindings): YurucommuPortableBindings {
  return {
    ...env,
    MEDIA: adaptTakoformV2ObjectBucket(env.MEDIA),
  };
}

export function createTakoformV2WorkerEntry(
  ...args: Parameters<typeof createYurucommuWorkerEntry>
) {
  const worker = createYurucommuWorkerEntry<YurucommuPortableBindings>(...args);
  return {
    fetch(
      request: Parameters<typeof worker.fetch>[0],
      env: V2Bindings,
      ctx: Parameters<typeof worker.fetch>[2],
    ) {
      return worker.fetch(request, adaptBindings(env), ctx);
    },
    queue(
      batch: TakoformV2QueueBatch,
      env: V2Bindings,
      ctx: Parameters<typeof worker.queue>[2],
    ) {
      const bindings = adaptBindings(env);
      return handleTakoformV2Queue(batch, (legacyBatch) =>
        worker.queue(legacyBatch, bindings, ctx),
      );
    },
    scheduled(
      event: Parameters<typeof worker.scheduled>[0],
      env: V2Bindings,
      ctx: Parameters<typeof worker.scheduled>[2],
    ) {
      return worker.scheduled(event, adaptBindings(env), ctx);
    },
  };
}
