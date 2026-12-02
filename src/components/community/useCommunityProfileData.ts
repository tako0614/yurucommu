import type { Accessor, Setter } from "solid-js";
import {
  ApiError,
  fetchCommunity,
  fetchCommunityMembers,
  type CommunityDetail,
  type CommunityMember,
} from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityProfileDataOptions {
  name: Accessor<string | undefined>;
  community: Accessor<CommunityDetail | null>;
  setCommunity: Setter<CommunityDetail | null>;
  setMembers: Setter<CommunityMember[]>;
  setLoading: Setter<boolean>;
  setError: Setter<string | null>;
  loadJoinRequests: (
    name: string,
    isCurrentLoad: () => boolean,
  ) => Promise<boolean>;
  clearJoinRequests: () => void;
  loadInvites: (name: string) => Promise<void>;
  clearInvites: () => void;
  t: Translate;
}

function canManageCommunity(
  readRole: Accessor<CommunityDetail["member_role"] | undefined>,
) {
  return readRole() === "owner" || readRole() === "moderator";
}

/** Owns the route-scoped community, member, and moderator data read sequence. */
export function useCommunityProfileData({
  name,
  community,
  setCommunity,
  setMembers,
  setLoading,
  setError,
  loadJoinRequests,
  clearJoinRequests,
  loadInvites,
  clearInvites,
  t,
}: CommunityProfileDataOptions) {
  let communityLoadGen = 0;
  const canManage = () => canManageCommunity(() => community()?.member_role);

  const loadCommunity = async () => {
    const currentName = name();
    if (!currentName) return;
    const gen = ++communityLoadGen;
    // Only show loading if no cached data
    if (!community()) setLoading(true);
    try {
      const data = await fetchCommunity(currentName);
      if (gen !== communityLoadGen) return;
      setCommunity(data);
      const membersData = await fetchCommunityMembers(currentName);
      if (gen !== communityLoadGen) return;
      setMembers(membersData);
      if (canManageCommunity(() => data.member_role)) {
        if (
          !(await loadJoinRequests(currentName, () => gen === communityLoadGen))
        )
          return;
        if (data.join_policy === "invite") {
          await loadInvites(currentName);
        } else {
          clearInvites();
        }
      } else {
        clearJoinRequests();
        clearInvites();
      }
    } catch (e) {
      if (gen !== communityLoadGen) return;
      console.error("Failed to load community:", e);
      // A 404 is a genuine not-found; the dedicated empty state already covers
      // that (community() stays null). Other failures are surfaced as an error
      // banner so they aren't silently collapsed into "not found".
      if (!(e instanceof ApiError && e.status === 404)) {
        setError(t("common.error"));
      }
    } finally {
      if (gen === communityLoadGen) setLoading(false);
    }
  };

  return { loadCommunity, canManage };
}
