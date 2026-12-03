import { createSignal } from "solid-js";
import {
  archiveDMConversation,
  fetchArchivedDMConversations,
  unarchiveDMConversation,
  type DMContact,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface DMArchiveOptions {
  isArchivedTab: () => boolean;
  isDisposed: () => boolean;
  removeInboxContact: (contact: DMContact) => void;
  loadContacts: () => Promise<unknown>;
  refreshDmUnread: () => unknown;
  setListError: (message: string | null) => void;
  t: Translate;
}

export function useDMArchive({
  isArchivedTab,
  isDisposed,
  removeInboxContact,
  loadContacts,
  refreshDmUnread,
  setListError,
  t,
}: DMArchiveOptions) {
  const [archived, setArchived] = createSignal<DMContact[]>([]);
  const [loadingArchived, setLoadingArchived] = createSignal(false);
  const [archiveBusy, setArchiveBusy] = createSignal<Record<string, boolean>>(
    {},
  );
  let archivedRead = 0;

  const loadArchived = async () => {
    if (isDisposed()) return;
    const ticket = ++archivedRead;
    const isCurrent = () => !isDisposed() && ticket === archivedRead;
    setLoadingArchived(true);
    setListError(null);
    try {
      const data = await fetchArchivedDMConversations();
      if (!isCurrent()) return;
      setArchived(data);
    } catch (e) {
      if (!isCurrent()) return;
      console.error("Failed to load archived conversations:", e);
      if (isArchivedTab()) setListError(t("common.error"));
    } finally {
      if (isCurrent()) setLoadingArchived(false);
    }
  };

  const beginArchiveChange = (contact: DMContact) => {
    if (archiveBusy()[contact.ap_id]) return false;
    setArchiveBusy((p) => ({ ...p, [contact.ap_id]: true }));
    return true;
  };

  const finishArchiveChange = (contact: DMContact) => {
    setArchiveBusy((p) => {
      const next = { ...p };
      delete next[contact.ap_id];
      return next;
    });
  };

  const handleArchive = async (contact: DMContact) => {
    if (!beginArchiveChange(contact)) return;
    // Optimistically drop it from the inbox; restore by reloading on failure.
    removeInboxContact(contact);
    try {
      await archiveDMConversation(contact.ap_id);
      void refreshDmUnread();
    } catch (e) {
      console.error("Failed to archive conversation:", e);
      setListError(t("dm.archiveFailed"));
      void loadContacts();
    } finally {
      finishArchiveChange(contact);
    }
  };

  const handleUnarchive = async (contact: DMContact) => {
    if (!beginArchiveChange(contact)) return;
    setArchived((prev) => prev.filter((c) => c.ap_id !== contact.ap_id));
    try {
      await unarchiveDMConversation(contact.ap_id);
      // It returns to the inbox; refresh both the inbox list and the badge.
      void loadContacts();
      void refreshDmUnread();
    } catch (e) {
      console.error("Failed to unarchive conversation:", e);
      setListError(t("dm.unarchiveFailed"));
      fetchArchivedDMConversations()
        .then(setArchived)
        .catch(() => {});
    } finally {
      finishArchiveChange(contact);
    }
  };

  return {
    archived,
    loadingArchived,
    loadArchived,
    handleArchive,
    handleUnarchive,
  };
}
