import { createEffect, type Accessor } from "solid-js";

const COMPOSER_MAX_PX = 5 * 24 + 16 + 2; // Five lines, padding and border.

function isNearBottom(log: HTMLDivElement) {
  return log.scrollHeight - log.scrollTop - log.clientHeight < 120;
}

interface DMConversationViewportOptions {
  scrollContainer: Accessor<HTMLDivElement | undefined>;
  messagesEnd: Accessor<HTMLDivElement | undefined>;
}

export function createDMConversationViewport({
  scrollContainer,
  messagesEnd,
}: DMConversationViewportOptions) {
  let prevLastId: string | null = null;
  let prevCount = 0;
  let didInitialScroll = false;

  const reset = () => {
    prevLastId = null;
    prevCount = 0;
    didInitialScroll = false;
  };

  const captureOlderPageAnchor = () => {
    const el = scrollContainer();
    const prevHeight = el?.scrollHeight ?? 0;
    return () => {
      if (el && el === scrollContainer()) {
        el.scrollTop += el.scrollHeight - prevHeight;
      }
    };
  };

  const observeMessages = (messages: Accessor<readonly { id: string }[]>) => {
    createEffect(() => {
      const list = messages();
      const lastId = list.length > 0 ? list[list.length - 1].id : null;
      if (lastId === prevLastId && list.length === prevCount) return;

      const isInitial = !didInitialScroll && list.length > 0;
      const el = scrollContainer();
      const nearBottom = !el || isNearBottom(el);
      prevLastId = lastId;
      prevCount = list.length;

      if (isInitial) {
        didInitialScroll = true;
        messagesEnd()?.scrollIntoView();
      } else if (nearBottom) {
        messagesEnd()?.scrollIntoView({ behavior: "smooth" });
      }
    });
  };

  const observeComposerSize = (
    input: Accessor<string>,
    composer: Accessor<HTMLTextAreaElement | undefined>,
  ) => {
    createEffect(() => {
      input();
      const el = composer();
      if (!el) return;
      // Keep the newest messages in view when the composer grows under them.
      const log = scrollContainer();
      const pinned = !!log && isNearBottom(log);
      el.style.height = "auto";
      // scrollHeight leaves out the border.
      const border = el.offsetHeight - el.clientHeight;
      el.style.height = `${Math.min(el.scrollHeight + border, COMPOSER_MAX_PX)}px`;
      if (pinned && log) log.scrollTop = log.scrollHeight;
    });
  };

  return {
    reset,
    captureOlderPageAnchor,
    observeMessages,
    observeComposerSize,
  };
}
