import type {
  EdgeObjectsBinding,
  EdgeQueueBatch,
} from "@takosjp/yurucommu-core/server";
import type { YurucommuPortableBindings } from "./yurucommu-worker-bindings.ts";
import { createYurucommuWorkerEntry } from "./yurucommu-worker-entry.ts";

type TakoformV2ObjectBucket = Omit<EdgeObjectsBinding, "list" | "put"> & {
  put(
    key: string,
    body: string | ArrayBuffer | ReadableStream,
    options: Parameters<EdgeObjectsBinding["put"]>[2],
  ): ReturnType<EdgeObjectsBinding["put"]>;
  list(options: Parameters<EdgeObjectsBinding["list"]>[0]): Promise<
    Omit<Awaited<ReturnType<EdgeObjectsBinding["list"]>>, "prefixes"> & {
      readonly prefixes?: readonly string[];
    }
  >;
};

type V2Bindings = Omit<YurucommuPortableBindings, "MEDIA"> & {
  readonly MEDIA: TakoformV2ObjectBucket;
};

export type TakoformV2QueueBatch = {
  readonly batchId: string;
  readonly queue: string;
  readonly messages: readonly {
    readonly id: string;
    readonly timestampMillis: number;
    readonly attempts: number;
    readonly body: Uint8Array;
  }[];
  acknowledge(id: string): Promise<void>;
  retry(id: string, delaySeconds?: number): Promise<void>;
  acknowledgeAll(): Promise<void>;
  retryAll(delaySeconds?: number): Promise<void>;
};

export function adaptTakoformV2ObjectBucket(
  media: TakoformV2ObjectBucket,
): EdgeObjectsBinding {
  if (
    !media ||
    typeof media.head !== "function" ||
    typeof media.get !== "function" ||
    typeof media.put !== "function" ||
    typeof media.delete !== "function" ||
    typeof media.list !== "function"
  ) {
    throw new TypeError("Takoform v2 requires the MEDIA ObjectBucket binding");
  }
  return {
    head: (key) => media.head(key),
    get: (key, options) => media.get(key, options),
    put: (key, body, options) => {
      // The v2 bucket accepts an ArrayBuffer, while Core can supply a view.
      // Copy only the view's byte range, including for non-Uint8Array views.
      const payload = ArrayBuffer.isView(body)
        ? Uint8Array.from(
            new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
          ).buffer
        : body;
      return media.put(key, payload, options);
    },
    delete: (key) => media.delete(key),
    list: async (options) => {
      const page = await media.list(options);
      return { ...page, prefixes: page.prefixes ?? [] };
    },
  };
}

function adaptBindings(env: V2Bindings): YurucommuPortableBindings {
  return {
    ...env,
    MEDIA: adaptTakoformV2ObjectBucket(env.MEDIA),
  };
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  // A message can exceed the argument limit of a single fromCharCode call.
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }
  return btoa(binary);
}

export async function handleTakoformV2Queue(
  batch: TakoformV2QueueBatch,
  handle: (batch: EdgeQueueBatch) => Promise<void>,
): Promise<void> {
  // Core's settlement API is synchronous. Preserve call order and wait for
  // the Host's durable outcomes before returning from its queue handler.
  let settlements = Promise.resolve();
  const settle = (operation: () => Promise<void>): void => {
    settlements = settlements.then(operation);
    // The handler may still be processing other messages when this rejects.
    void settlements.catch(() => {});
  };
  try {
    await handle({
      batchId: batch.batchId,
      queue: batch.queue,
      messages: batch.messages.map(
        ({ id, timestampMillis, attempts, body }) => ({
          id,
          timestampMillis,
          attempts,
          body: {
            encoding: "base64",
            data: base64(body),
          },
          acknowledge: () => settle(() => batch.acknowledge(id)),
          retry: (options) =>
            settle(() => batch.retry(id, options?.delaySeconds)),
        }),
      ),
      acknowledgeAll: () => settle(() => batch.acknowledgeAll()),
      retryAll: (options) =>
        settle(() => batch.retryAll(options?.delaySeconds)),
    });
  } finally {
    await settlements;
  }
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
