import { createEffect, createSignal, on, type Accessor } from "solid-js";
import { deleteCommunityMessage, type DMContact } from "../../lib/api.ts";
import type { DMHistoryToken } from "../../lib/dm-history.ts";

type MessageTarget = { id: string };

interface CommunityMessageDeletionOptions {
  messages: Accessor<readonly MessageTarget[]>;
  activation: Accessor<DMHistoryToken | null>;
  contact: Accessor<Pick<DMContact, "ap_id" | "type">>;
  history: {
    owns: (token: DMHistoryToken) => boolean;
    remove: (token: DMHistoryToken, id: string) => void;
  };
  scrollContainer: Accessor<HTMLDivElement | undefined>;
  composer: Accessor<HTMLTextAreaElement | undefined>;
  reportFailure: () => void;
}

export function useCommunityMessageDeletion({
  messages,
  activation,
  contact,
  history,
  scrollContainer,
  composer,
  reportFailure,
}: CommunityMessageDeletionOptions) {
  const [deletingMessage, setDeletingMessage] = createSignal<
    Record<string, boolean>
  >({});
  const isDeleting = (message: MessageTarget) => deletingMessage()[message.id];

  // Delete one of YOUR OWN community-chat messages. The backend enforces
  // author-or-manager ownership; we expose it for own messages (community chat
  // only — DM edit/delete isn't surfaced yet). On success the bubble is removed.
  // The bare tap stages the message behind the shared ConfirmSheet — the tiny
  // inline delete affordance is too easy to hit for an unrecoverable action.
  const [pendingDeleteMessage, setPendingDeleteMessage] = createSignal<{
    message: MessageTarget;
    token: DMHistoryToken;
    /** 削除 was pressed from the keyboard (a click with detail 0). */
    byKeyboard: boolean;
  } | null>(null);
  // Keyboard focus through a delete. The confirm hands focus back to 削除,
  // which was disabled while deleting (focus fell to <body>), and the removed
  // bubble took its 削除 with it. 削除 now stays focusable while the request
  // runs. Once the bubble goes, if focus went with it, focus moves to the
  // nearest of my other messages' 削除 that is not deleting (later first at
  // the same distance), or else the message field.
  // Only for a delete pressed from the keyboard: a mouse click or tap also
  // leaves focus on 削除, and moving it scrolled the chat away from where the
  // user was reading (and could raise the on-screen keyboard).
  const refocusAfterDelete = new Set<string>();
  // The 削除 that had focus last, so focus lost elsewhere (a button that
  // disabled itself meanwhile) is not pulled onto a 削除.
  let focusedDeleteFor: string | null = null;
  const focusIsLost = () => {
    const active = document.activeElement;
    return !active || active === document.body || !active.isConnected;
  };
  const deleteButtonFor = (id: string) =>
    scrollContainer()?.querySelector<HTMLElement>(
      `[data-delete-for="${CSS.escape(id)}"]:not([aria-disabled="true"])`,
    );
  createEffect(
    on(
      () => messages().map((message) => message.id),
      (ids, previous) => {
        if (!previous) return;
        for (const removed of [...refocusAfterDelete]) {
          if (ids.includes(removed)) continue;
          refocusAfterDelete.delete(removed);
          const at = previous.indexOf(removed);
          if (at === -1 || focusedDeleteFor !== removed) continue;
          const nearest: string[] = [];
          for (let d = 1; d < previous.length; d++) {
            if (at + d < previous.length) nearest.push(previous[at + d]);
            if (at - d >= 0) nearest.push(previous[at - d]);
          }
          queueMicrotask(() => {
            if (!focusIsLost()) return;
            const next = nearest
              .filter((id) => ids.includes(id))
              .map(deleteButtonFor)
              .find(Boolean);
            (next ?? composer())?.focus();
          });
        }
      },
    ),
  );
  const deleteMessage = async (
    message: MessageTarget,
    token: DMHistoryToken,
  ) => {
    if (
      !history.owns(token) ||
      contact().type !== "community" ||
      isDeleting(message)
    )
      return;
    const contactApId = contact().ap_id;
    setDeletingMessage((prev) => ({ ...prev, [message.id]: true }));
    try {
      await deleteCommunityMessage(contactApId, message.id);
      history.remove(token, message.id);
    } catch (e) {
      if (history.owns(token)) {
        console.error("Failed to delete message:", e);
        reportFailure();
      }
    } finally {
      // Spent by the bubble going away; a failure leaves focus on 削除.
      refocusAfterDelete.delete(message.id);
      if (history.owns(token))
        setDeletingMessage((prev) => ({ ...prev, [message.id]: false }));
    }
  };

  const requestDelete = (
    message: MessageTarget,
    event: Pick<MouseEvent, "detail">,
  ) => {
    if (isDeleting(message)) return;
    const token = activation();
    if (token) {
      setPendingDeleteMessage({
        message,
        token,
        byKeyboard: event.detail === 0,
      });
    }
  };

  const confirmDelete = () => {
    const pending = pendingDeleteMessage();
    if (pending?.byKeyboard) refocusAfterDelete.add(pending.message.id);
    setPendingDeleteMessage(null);
    if (pending) void deleteMessage(pending.message, pending.token);
  };

  return {
    isDeleting,
    confirmationOpen: () => pendingDeleteMessage() !== null,
    requestDelete,
    confirmDelete,
    cancelDelete: () => setPendingDeleteMessage(null),
    focusDelete: (message: MessageTarget) => {
      focusedDeleteFor = message.id;
    },
    blurDelete: (event: Pick<FocusEvent, "relatedTarget">) => {
      if (event.relatedTarget) focusedDeleteFor = null;
    },
    reset: () => {
      setDeletingMessage({});
      setPendingDeleteMessage(null);
      refocusAfterDelete.clear();
    },
  };
}
