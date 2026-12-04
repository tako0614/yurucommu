import { createSignal, onCleanup, type Accessor } from "solid-js";
import {
  fetchDMContacts,
  fetchDMRequests,
  rejectDMRequest,
  type DMContact,
  type DMRequest,
} from "../lib/api.ts";

interface DMInboxOptions {
  showingRequests: Accessor<boolean>;
  errorMessage: Accessor<string>;
}

export function createDMInbox({
  showingRequests,
  errorMessage,
}: DMInboxOptions) {
  const [contacts, setContacts] = createSignal<DMContact[]>([]);
  const [communities, setCommunities] = createSignal<DMContact[]>([]);
  const [requests, setRequests] = createSignal<DMRequest[]>([]);
  const [requestCount, setRequestCount] = createSignal(0);
  const [loading, setLoading] = createSignal(true);
  const [listError, setListError] = createSignal<string | null>(null);
  // Requests are also lazy-loaded per tab open; without their own flag the tab
  // renders "no requests" while the fetch is still in flight.
  const [loadingRequests, setLoadingRequests] = createSignal(false);

  let disposed = false;
  let contactsRead = 0;
  let requestsRead = 0;
  // A post-ACK refresh retires older reads before they can restore a pending
  // row/count. Each finalizer also belongs to its exact read, not the page.
  const invalidateListReads = () => {
    contactsRead++;
    requestsRead++;
  };
  onCleanup(() => {
    disposed = true;
    invalidateListReads();
  });

  // Load contacts - no dependencies on contactId to prevent reloading
  const loadContacts = async () => {
    if (disposed) return null;
    const ticket = ++contactsRead;
    const isCurrent = () => !disposed && ticket === contactsRead;
    // Only show loading if no cached data
    if (contacts().length === 0 && communities().length === 0) setLoading(true);
    setListError(null);
    try {
      const data = await fetchDMContacts();
      if (!isCurrent()) return null;
      setContacts(data.mutual_followers);
      setCommunities(data.communities);
      setRequestCount(data.request_count);
      return data;
    } catch (e) {
      if (!isCurrent()) return null;
      console.error("Failed to load contacts:", e);
      setListError(errorMessage());
      return null;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  const loadRequests = async () => {
    if (disposed) return;
    const ticket = ++requestsRead;
    const isCurrent = () => !disposed && ticket === requestsRead;
    setListError(null);
    setLoadingRequests(true);
    try {
      const data = await fetchDMRequests();
      if (!isCurrent()) return;
      setRequests(data);
    } catch (e) {
      if (!isCurrent()) return;
      console.error("Failed to load requests:", e);
      setListError(errorMessage());
    } finally {
      if (isCurrent()) setLoadingRequests(false);
    }
  };

  const refreshInbox = () => {
    void loadContacts();
    if (showingRequests()) void loadRequests();
  };

  const handleUserMessageSent = () => {
    if (disposed) return;
    invalidateListReads();
    // The contacts endpoint owns the count; the bounded Requests list does not.
    refreshInbox();
  };

  const handleRejectRequest = async (senderApId: string) => {
    try {
      await rejectDMRequest(senderApId);
      if (disposed) return;
      invalidateListReads();
      setRequests((prev) => prev.filter((r) => r.sender.ap_id !== senderApId));
      setRequestCount((prev) => Math.max(0, prev - 1));
      refreshInbox();
    } catch (e) {
      if (disposed) return;
      console.error("Failed to reject request:", e);
      setListError(errorMessage());
    }
  };

  const removeInboxContact = (contact: DMContact) => {
    setContacts((prev) => prev.filter((c) => c.ap_id !== contact.ap_id));
  };

  const clearContactUnread = (contact: DMContact) => {
    if (contact.type === "user") {
      setContacts((prev) =>
        prev.map((c) =>
          c.ap_id === contact.ap_id ? { ...c, unread_count: 0 } : c,
        ),
      );
    } else {
      setCommunities((prev) =>
        prev.map((c) =>
          c.ap_id === contact.ap_id ? { ...c, unread_count: 0 } : c,
        ),
      );
    }
  };

  return {
    contacts,
    communities,
    requests,
    requestCount,
    loading,
    loadingRequests,
    listError,
    setListError,
    isDisposed: () => disposed,
    loadContacts,
    loadRequests,
    refreshInbox,
    handleUserMessageSent,
    handleRejectRequest,
    removeInboxContact,
    clearContactUnread,
  };
}
