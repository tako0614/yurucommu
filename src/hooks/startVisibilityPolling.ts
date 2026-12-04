import { onCleanup } from "solid-js";

const VISIBILITY_POLL_INTERVAL_MS = 30000;

/** Start visibility-gated polling in the current mounted scope. */
export function startVisibilityPolling(refresh: () => unknown): void {
  let intervalId: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };

  const start = () => {
    if (intervalId !== null) return;
    intervalId = setInterval(() => {
      void refresh();
    }, VISIBILITY_POLL_INTERVAL_MS);
  };

  const handleVisibility = () => {
    if (document.hidden) {
      stop();
    } else {
      // Refresh immediately on return, then resume the interval.
      void refresh();
      start();
    }
  };

  if (!document.hidden) start();

  document.addEventListener("visibilitychange", handleVisibility);

  onCleanup(() => {
    stop();
    document.removeEventListener("visibilitychange", handleVisibility);
  });
}
