import { createSignal } from "solid-js";
import {
  fetchBlockedUsers,
  fetchMutedUsers,
  unblockUser,
  unmuteUser,
} from "../../lib/api.ts";
import type { Actor } from "../../types/index.ts";

interface PersonalModerationListOptions {
  fetchUsers: () => Promise<Actor[]>;
  removeUser: (userApId: string) => Promise<unknown>;
  loadError: string;
  removeError: string;
}

interface PersonalModerationFailureHandlers {
  onLoadFailure: () => void;
  onRemoveFailure: () => void;
}

export function createPersonalModerationLists({
  onLoadFailure,
  onRemoveFailure,
}: PersonalModerationFailureHandlers) {
  const createList = ({
    fetchUsers,
    removeUser,
    loadError,
    removeError,
  }: PersonalModerationListOptions) => {
    const [users, setUsers] = createSignal<Actor[]>([]);
    const [loading, setLoading] = createSignal(false);

    const refresh = () => {
      if (users().length === 0) setLoading(true);
      fetchUsers()
        .then(setUsers)
        .catch((error) => {
          console.error(loadError, error);
          onLoadFailure();
        })
        .finally(() => setLoading(false));
    };

    const remove = async (userApId: string) => {
      try {
        await removeUser(userApId);
        setUsers((previous) => previous.filter((u) => u.ap_id !== userApId));
      } catch (error) {
        console.error(removeError, error);
        onRemoveFailure();
      }
    };

    return { users, loading, refresh, remove };
  };

  // Each list retains its own rows and loading flag across section changes.
  return {
    blocked: createList({
      fetchUsers: fetchBlockedUsers,
      removeUser: unblockUser,
      loadError: "Failed to load blocked users:",
      removeError: "Failed to unblock:",
    }),
    muted: createList({
      fetchUsers: fetchMutedUsers,
      removeUser: unmuteUser,
      loadError: "Failed to load muted users:",
      removeError: "Failed to unmute:",
    }),
  };
}
