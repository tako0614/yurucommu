export const TAKOFORM_V2_WORKER_ENTRYPOINT = "yurucommu-worker.js";

export const TAKOFORM_V2_WORKER_PATH = new URL(
  "../deploy/takoform-v2/.generated/" + TAKOFORM_V2_WORKER_ENTRYPOINT,
  import.meta.url,
);
