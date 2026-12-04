import { expect, test } from "bun:test";
import { createDMConversationViewport } from "./createDMConversationViewport.ts";

function createViewport() {
  let container: HTMLDivElement | undefined;
  const viewport = createDMConversationViewport({
    scrollContainer: () => container,
    messagesEnd: () => undefined,
  });

  return {
    capture: viewport.captureOlderPageAnchor,
    attach(
      log: Pick<HTMLDivElement, "scrollTop" | "scrollHeight"> | undefined,
    ) {
      container = log as HTMLDivElement | undefined;
    },
  };
}

test("restores the older page anchor using only the added height", () => {
  const viewport = createViewport();
  const log = { scrollTop: 40, scrollHeight: 300 };
  viewport.attach(log);
  const restore = viewport.capture();

  log.scrollTop = 60;
  log.scrollHeight = 420;
  restore();

  expect(log.scrollTop).toBe(180);
});

test("leaves both logs alone when the captured scroll container has been replaced", () => {
  const viewport = createViewport();
  const previous = { scrollTop: 40, scrollHeight: 300 };
  viewport.attach(previous);
  const restore = viewport.capture();

  previous.scrollHeight = 420;
  const replacement = { scrollTop: 25, scrollHeight: 500 };
  viewport.attach(replacement);
  restore();

  expect(previous.scrollTop).toBe(40);
  expect(replacement.scrollTop).toBe(25);
});

test("does not scroll a log that mounts after the anchor was captured", () => {
  const viewport = createViewport();
  const restore = viewport.capture();

  const log = { scrollTop: 25, scrollHeight: 500 };
  viewport.attach(log);
  restore();

  expect(log.scrollTop).toBe(25);
});
