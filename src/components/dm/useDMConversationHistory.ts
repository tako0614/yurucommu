import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js";
import {
  fetchCommunityMessages,
  fetchUserDMMessages,
  markCommunityAsRead,
  markDMAsRead,
  type CommunityMessage,
  type DMContact,
} from "../../lib/api.ts";
import { createDMHistory, type DMHistoryToken } from "../../lib/dm-history.ts";
import type { DMMessage } from "../../types/index.ts";

type ChatMessage = DMMessage | CommunityMessage;
const MESSAGE_POLL_MS = 4000;

const historyReader = (contactType: DMContact["type"]) =>
  contactType === "community" ? fetchCommunityMessages : fetchUserDMMessages;

export function useDMConversationHistory(
  contact: () => Pick<DMContact, "ap_id" | "type">,
  onRead: () => void,
) {
  // The history first publishes on activation, after the signal is initialized.
  const history = createDMHistory<ChatMessage>((snapshot) => {
    setHistorySnapshot(snapshot);
  });
  const [historySnapshot, setHistorySnapshot] = createSignal(
    history.snapshot(),
  );
  // Preserve message reference equality so metadata updates do not rerun the
  // scroll and focus effects.
  const messages = createMemo(() => historySnapshot().messages);
  const loading = createMemo(() => historySnapshot().loading);
  const hasMoreOlder = createMemo(() => historySnapshot().hasMore);
  const loadingOlder = createMemo(() => historySnapshot().loadingOlder);
  const historyError = createMemo(() => historySnapshot().error);
  const [retryingHistory, setRetryingHistory] = createSignal(false);
  let activation: DMHistoryToken | null = null;

  const refreshMessages = async (
    token: DMHistoryToken,
    contactApId: string,
    contactType: DMContact["type"],
    mode: "initial" | "poll",
  ) => {
    const result = await history.readNewest(token, mode, () =>
      historyReader(contactType)(contactApId),
    );
    if (
      !history.owns(token) ||
      !result.applied ||
      (mode !== "initial" && !result.changed)
    )
      return;
    try {
      if (contactType === "community") await markCommunityAsRead(contactApId);
      else await markDMAsRead(contactApId);
      if (history.owns(token)) onRead();
    } catch {
      // Read marking does not change the accepted history.
    }
  };

  const loadOlder = async (captureScrollAnchor: () => () => void) => {
    const token = activation;
    if (!token || !history.owns(token)) return;
    const contactApId = contact().ap_id;
    const contactType = contact().type;
    const restoreScroll = captureScrollAnchor();
    const applied = await history.readOlder(token, (cursor) =>
      historyReader(contactType)(contactApId, { before: cursor }),
    );
    if (!applied) return;
    queueMicrotask(() => {
      if (applied.isCurrent()) restoreScroll();
    });
  };

  // Re-run the conversation's first read after it failed. The 4s poll cannot
  // clear that failure for an empty conversation (it ignores empty replies), so
  // without this the thread stays on the error until it is reopened.
  const retryHistory = async () => {
    const token = activation;
    if (!token || !history.owns(token) || retryingHistory()) return;
    setRetryingHistory(true);
    try {
      await refreshMessages(token, contact().ap_id, contact().type, "initial");
    } finally {
      // A retry still in flight for the previous conversation must not
      // clear (or hold) this one's flag; the switch already reset it.
      if (activation === token) setRetryingHistory(false);
    }
  };

  const observeConversation = (
    actorApId: () => string,
    resetView: () => void,
  ) => {
    // Track the contact and actor fields that key a history activation.
    createEffect(
      on(
        () => [contact().ap_id, contact().type, actorApId()] as const,
        ([contactApId, contactType]) => {
          const token = history.activate();
          activation = token;
          setRetryingHistory(false);
          resetView();
          void refreshMessages(token, contactApId, contactType, "initial");

          const intervalId = window.setInterval(() => {
            if (document.hidden) return;
            void refreshMessages(token, contactApId, contactType, "poll");
          }, MESSAGE_POLL_MS);

          onCleanup(() => {
            history.invalidate(token);
            window.clearInterval(intervalId);
          });
        },
      ),
    );
  };

  const captureActiveWrite = () => {
    const token = activation;
    if (!token || !history.owns(token)) return null;
    return {
      isCurrent: () => history.owns(token),
      acknowledge: (message: ChatMessage) =>
        history.acknowledge(token, message),
    };
  };

  return {
    messages,
    loading,
    hasMoreOlder,
    loadingOlder,
    historyError,
    retryingHistory,
    deletionContext: {
      activation: () => activation,
      history: { owns: history.owns, remove: history.remove },
    },
    observeConversation,
    loadOlder,
    retryHistory,
    captureActiveWrite,
  };
}
