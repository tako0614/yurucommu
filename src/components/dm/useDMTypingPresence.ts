import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js";
import {
  fetchUserDMTyping,
  sendUserDMTyping,
  type DMContact,
} from "../../lib/api.ts";

const TYPING_POLL_MS = 4000;
const TYPING_THROTTLE_MS = 2000;

// A contact is remote when its AP-ID host differs from this instance's host.
// Typing indicators are local-only (no federation delivery), so polling a
// remote peer's typing state can never return true and is a dead 4s request.
function isRemoteContact(apId: string): boolean {
  try {
    return new URL(apId).host !== window.location.host;
  } catch {
    return false;
  }
}

export function useDMTypingPresence(
  contact: Accessor<Pick<DMContact, "ap_id" | "type">>,
) {
  const [isTyping, setIsTyping] = createSignal(false);
  // The outgoing throttle belongs to the mounted panel across contact changes.
  let lastTypingSent = 0;

  createEffect(() => {
    const contactApId = contact().ap_id;
    const contactType = contact().type;

    if (contactType !== "user" || isRemoteContact(contactApId)) {
      setIsTyping(false);
      return;
    }

    let cancelled = false;
    const pollTyping = async () => {
      if (document.hidden) return; // don't poll typing state in a backgrounded tab
      try {
        const typing = await fetchUserDMTyping(contactApId);
        if (!cancelled) {
          setIsTyping(typing.is_typing);
        }
      } catch {
        if (!cancelled) {
          setIsTyping(false);
        }
      }
    };

    pollTyping();
    const intervalId = window.setInterval(pollTyping, TYPING_POLL_MS);
    onCleanup(() => {
      cancelled = true;
      window.clearInterval(intervalId);
    });
  });

  const sendTyping = async (value: string) => {
    if (contact().type !== "user") return;
    if (!value.trim()) return;
    const now = Date.now();
    if (now - lastTypingSent < TYPING_THROTTLE_MS) return;
    lastTypingSent = now;
    try {
      await sendUserDMTyping(contact().ap_id);
    } catch (e) {
      console.error("Failed to send typing:", e);
    }
  };

  return { isTyping, sendTyping };
}
