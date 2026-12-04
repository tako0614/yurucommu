import { createSignal, type Accessor } from "solid-js";
import {
  ApiError,
  sendCommunityMessage,
  sendUserDMMessage,
  type DMContact,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";
import { classifyWriteFailure } from "../../lib/write-outcome.ts";
import type { useDMConversationHistory } from "./useDMConversationHistory.ts";

interface DMMessageComposerOptions {
  contact: Accessor<Pick<DMContact, "ap_id" | "type">>;
  captureActiveWrite: ReturnType<
    typeof useDMConversationHistory
  >["captureActiveWrite"];
  onUserMessageSent: Accessor<(() => void) | undefined>;
  t: Translate;
}

export function createDMMessageComposer({
  contact,
  captureActiveWrite,
  onUserMessageSent,
  t,
}: DMMessageComposerOptions) {
  const [input, setInput] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);
  const sendDisabled = () => !input().trim() || sending();

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const text = input().trim();
    if (!text || sending()) return;
    const write = captureActiveWrite();
    if (!write) return;

    setSending(true);
    setErrorMessage(null);
    // Clear the input at SEND time, not on completion: the input stays editable
    // while the request is in flight, and a completion-time setInput("") would
    // wipe whatever the user typed during the await.
    setInput("");
    // Bind to the target conversation: the panel isn't remounted on a thread
    // switch, so an A→B switch mid-send must not inject A's bubble into B.
    const sentApId = contact().ap_id;
    const sentType = contact().type;
    const notifyUserMessageSent = onUserMessageSent();
    let userMessageSent = false;
    const stillOnConversation = write.isCurrent;
    try {
      if (sentType === "community") {
        const newMsg = await sendCommunityMessage(sentApId, text);
        // Dedupe by id: a concurrent poll may have already merged this message.
        if (stillOnConversation()) {
          write.acknowledge(newMsg);
        }
      } else {
        const { message } = await sendUserDMMessage(sentApId, text);
        userMessageSent = true;
        if (stillOnConversation()) {
          write.acknowledge(message);
        }
      }
    } catch (e) {
      console.error("Failed to send message:", e);
      // A community whose post_policy is mods/owners lets ordinary members READ
      // + type but returns 403 with a meaningful body on send; surface it instead
      // of a generic error so the user understands posting is restricted. Guard
      // on the conversation too: if the user switched threads mid-send, this
      // conversation-specific error must not surface under the new thread.
      if (stillOnConversation()) {
        setErrorMessage(
          classifyWriteFailure(e) === "unconfirmed"
            ? t("dm.sendUnconfirmed")
            : e instanceof ApiError && e.status === 403
              ? e.message
              : t("dm.sendRejected"),
        );
        // Retain rejected/unconfirmed drafts without overwriting text typed
        // during the request. An unconfirmed send may already be in history.
        setInput((cur) => (cur.trim() === "" ? text : cur));
      }
    } finally {
      setSending(false);
    }
    // Acceptance belongs to the acknowledged DM, even if its panel was closed
    // or another conversation is now visible. Parent cleanup fences its reads.
    // A UI refresh exception must never turn this successful send into a
    // rejected/unconfirmed send or restore the sent draft.
    if (userMessageSent) {
      try {
        notifyUserMessageSent?.();
      } catch (e) {
        console.error("Failed to refresh DM requests after sending:", e);
      }
    }
  };

  return {
    input,
    setInput,
    errorMessage,
    setErrorMessage,
    sendDisabled,
    submit,
  };
}
