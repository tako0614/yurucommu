import {
  createEffect,
  createMemo,
  createSignal,
  type Accessor,
} from "solid-js";
import type { Params, SearchParams } from "@solidjs/router";
import { fetchDMContact, type DMContact } from "../lib/api.ts";

/**
 * Validate and decode contactId URL parameter
 * ActivityPub IDs are typically URLs like https://example.com/users/username
 * Returns null if the contactId is invalid
 */
function validateAndDecodeContactId(
  contactId: string | undefined,
): string | null {
  if (!contactId) return null;

  try {
    const decoded = decodeURIComponent(contactId);

    // ActivityPub ID validation:
    // 1. Must be a valid URL format (for remote actors)
    // 2. Or a local identifier pattern
    // Max length check to prevent DoS
    if (decoded.length > 2048) {
      console.warn("ContactId too long:", decoded.length);
      return null;
    }

    // Check if it's a valid URL (ActivityPub IDs are typically URLs)
    try {
      const url = new URL(decoded);
      // Only allow http and https protocols
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        console.warn("Invalid protocol in contactId:", url.protocol);
        return null;
      }
      return decoded;
    } catch {
      // Not a URL, check if it matches local identifier pattern
      // Local IDs might be simple strings without special characters
      // Allow alphanumeric, hyphens, underscores, and dots
      if (/^[\w\-.@]+$/.test(decoded)) {
        return decoded;
      }
      console.warn("Invalid contactId format:", decoded);
      return null;
    }
  } catch (e) {
    console.warn("Failed to decode contactId:", e);
    return null;
  }
}

interface DMContactRoute {
  searchParams: Partial<SearchParams>;
  params: Params;
  contacts: Accessor<DMContact[]>;
  communities: Accessor<DMContact[]>;
  loading: Accessor<boolean>;
}

export function createDMContactSelection() {
  const [selectedContact, setSelectedContact] = createSignal<DMContact | null>(
    null,
  );
  // Deep-link resolution state for a contactId not present in the loaded list.
  const [resolving, setResolving] = createSignal(false);
  const [notFound, setNotFound] = createSignal(false);

  const selectContact = (contact: DMContact) => {
    setNotFound(false);
    setResolving(false);
    setSelectedContact(contact);
  };

  const clearSelection = () => {
    setSelectedContact(null);
    setNotFound(false);
    setResolving(false);
  };

  const showChat = () => selectedContact() !== null;

  const bindRoute = ({
    searchParams,
    params,
    contacts,
    communities,
    loading,
  }: DMContactRoute) => {
    // Validate and decode the open-conversation id. The canonical form is the
    // `?c=` query param: an ActivityPub id is a full URL, and a path segment
    // (`/dm/:contactId`) gets its `%2F` decoded on a server round-trip (refresh /
    // bookmark / share), splitting it into multiple segments so the route no
    // longer matches and the page renders blank. Query params survive that
    // round-trip intact. The legacy path param is still read as a fallback so an
    // in-session client navigation to the old shape keeps working.
    const validContactId = createMemo(() =>
      validateAndDecodeContactId(
        (typeof searchParams.c === "string" ? searchParams.c : undefined) ??
          params.contactId,
      ),
    );

    // Resolve a contactId that is not present in the loaded contact list by
    // fetching the actor/community directly. This turns an otherwise silent
    // dead-end (e.g. a brand-new thread, or a freshly reached community) into
    // either an opened conversation or an explicit not-found state.
    const resolveDeepLink = async (vcId: string) => {
      setResolving(true);
      setNotFound(false);
      try {
        const contact = await fetchDMContact(vcId);
        // Guard against a stale resolve if the URL changed while in flight.
        if (validContactId() !== vcId) return;
        if (contact) {
          setSelectedContact(contact);
        } else {
          setSelectedContact(null);
          setNotFound(true);
        }
      } catch (e) {
        if (validContactId() !== vcId) return;
        console.error("Failed to resolve contact:", e);
        setSelectedContact(null);
        setNotFound(true);
      } finally {
        if (validContactId() === vcId) setResolving(false);
      }
    };

    // Select the contact matching the current URL param, falling back to a
    // direct fetch when it is not in the loaded list.
    const selectFromContactId = (vcId: string) => {
      const allContacts = [...contacts(), ...communities()];
      const contact = allContacts.find((c) => c.ap_id === vcId);
      if (contact) {
        setNotFound(false);
        setResolving(false);
        // This effect re-runs whenever the polled contacts list refreshes, which
        // re-derives `contact` as a fresh object. Only swap the selection when the
        // conversation identity actually changes — otherwise the chat panel sees a
        // new `contact` reference every poll and reloads (stuck "Loading...").
        if (selectedContact()?.ap_id !== contact.ap_id) {
          setSelectedContact(contact);
        }
      } else {
        void resolveDeepLink(vcId);
      }
    };

    // Whether to render the deep-link resolving / not-found overlay instead of
    // the contact list (a contactId is in the URL but no contact is selected).
    const showDeepLinkState = () =>
      !showChat() && !!validContactId() && (resolving() || notFound());

    const observeRoute = () => {
      // Handle contact selection when URL changes (after initial load)
      createEffect(() => {
        const vcId = validContactId();
        if (!loading() && vcId) {
          selectFromContactId(vcId);
        } else if (!vcId) {
          clearSelection();
        }
      });
    };

    return { validContactId, showDeepLinkState, observeRoute };
  };

  return {
    selectedContact,
    resolving,
    showChat,
    selectContact,
    clearSelection,
    bindRoute,
  };
}
