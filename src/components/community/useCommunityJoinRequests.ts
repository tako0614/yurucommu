import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  acceptCommunityJoinRequest,
  fetchCommunityJoinRequests,
  fetchCommunityMembers,
  rejectCommunityJoinRequest,
  type CommunityDetail,
  type CommunityJoinRequest,
  type CommunityMember,
} from "../../lib/api.ts";
import { pushToast, type ToastWriter } from "../../atoms/toast.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityJoinRequestsOptions {
  community: Accessor<CommunityDetail | null>;
  setCommunity: Setter<CommunityDetail | null>;
  setMembers: Setter<CommunityMember[]>;
  writeToast: ToastWriter;
  t: Translate;
}

/** Owns the managed request list, confirmation and approve/reject settlement. */
export function useCommunityJoinRequests({
  community,
  setCommunity,
  setMembers,
  writeToast,
  t,
}: CommunityJoinRequestsOptions) {
  const [joinRequests, setJoinRequests] = createSignal<CommunityJoinRequest[]>(
    [],
  );
  const [loadingRequests, setLoadingRequests] = createSignal(false);
  const [requestAction, setRequestAction] = createSignal<
    Record<string, boolean>
  >({});
  const [pendingRequest, setPendingRequest] = createSignal<{
    request: CommunityJoinRequest;
    action: "accept" | "reject";
  } | null>(null);

  const loadJoinRequests = async (
    name: string,
    isCurrentLoad: () => boolean,
  ) => {
    setLoadingRequests(true);
    try {
      const requestsData = await fetchCommunityJoinRequests(name);
      if (!isCurrentLoad()) return false;
      setJoinRequests(requestsData);
      return true;
    } finally {
      setLoadingRequests(false);
    }
  };

  // Panel buttons stage the action; the shared ConfirmSheet runs it.
  const handleAcceptRequest = (request: CommunityJoinRequest) => {
    if (requestAction()[request.ap_id]) return;
    setPendingRequest({ request, action: "accept" });
  };

  const handleRejectRequest = (request: CommunityJoinRequest) => {
    if (requestAction()[request.ap_id]) return;
    setPendingRequest({ request, action: "reject" });
  };

  const confirmRequest = async () => {
    const pending = pendingRequest();
    setPendingRequest(null);
    if (!pending) return;
    if (pending.action === "accept") {
      await runAcceptRequest(pending.request);
    } else {
      await runRejectRequest(pending.request);
    }
  };

  const runAcceptRequest = async (request: CommunityJoinRequest) => {
    const comm = community();
    if (!comm) return;
    if (requestAction()[request.ap_id]) return;
    setRequestAction((prev) => ({ ...prev, [request.ap_id]: true }));
    try {
      await acceptCommunityJoinRequest(comm.name, request.ap_id);
      setJoinRequests((prev) => prev.filter((r) => r.ap_id !== request.ap_id));
      const membersData = await fetchCommunityMembers(comm.name);
      setMembers(membersData);
      setCommunity((prev) =>
        prev ? { ...prev, member_count: prev.member_count + 1 } : null,
      );
      pushToast(writeToast, t("feedback.requestApproved"), {
        kind: "success",
      });
    } catch (e) {
      console.error("Failed to accept join request:", e);
      pushToast(writeToast, t("feedback.actionFailed"), { kind: "error" });
    } finally {
      setRequestAction((prev) => ({ ...prev, [request.ap_id]: false }));
    }
  };

  const runRejectRequest = async (request: CommunityJoinRequest) => {
    const comm = community();
    if (!comm) return;
    if (requestAction()[request.ap_id]) return;
    setRequestAction((prev) => ({ ...prev, [request.ap_id]: true }));
    try {
      await rejectCommunityJoinRequest(comm.name, request.ap_id);
      setJoinRequests((prev) => prev.filter((r) => r.ap_id !== request.ap_id));
      pushToast(writeToast, t("feedback.requestRejected"), {
        kind: "success",
      });
    } catch (e) {
      console.error("Failed to reject join request:", e);
      pushToast(writeToast, t("feedback.actionFailed"), { kind: "error" });
    } finally {
      setRequestAction((prev) => ({ ...prev, [request.ap_id]: false }));
    }
  };

  return {
    joinRequests,
    loadingRequests,
    requestAction,
    pendingRequest,
    clearJoinRequests: () => setJoinRequests([]),
    loadJoinRequests,
    handleAcceptRequest,
    handleRejectRequest,
    confirmRequest,
    cancelRequest: () => setPendingRequest(null),
  };
}
