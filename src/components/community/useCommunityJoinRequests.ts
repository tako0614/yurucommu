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

type JoinRequestAction = "accept" | "reject";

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
    action: JoinRequestAction;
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
  const stageRequest = (
    request: CommunityJoinRequest,
    action: JoinRequestAction,
  ) => {
    if (requestAction()[request.ap_id]) return;
    setPendingRequest({ request, action });
  };

  const confirmRequest = async () => {
    const pending = pendingRequest();
    setPendingRequest(null);
    if (!pending) return;
    await runRequest(pending.request, pending.action);
  };

  const runRequest = async (
    request: CommunityJoinRequest,
    action: JoinRequestAction,
  ) => {
    const comm = community();
    if (!comm) return;
    if (requestAction()[request.ap_id]) return;
    setRequestAction((prev) => ({ ...prev, [request.ap_id]: true }));
    const isApproval = action === "accept";
    try {
      const send = isApproval
        ? acceptCommunityJoinRequest
        : rejectCommunityJoinRequest;
      await send(comm.name, request.ap_id);
      setJoinRequests((prev) => prev.filter((r) => r.ap_id !== request.ap_id));
      if (isApproval) {
        const membersData = await fetchCommunityMembers(comm.name);
        setMembers(membersData);
        setCommunity((prev) =>
          prev ? { ...prev, member_count: prev.member_count + 1 } : null,
        );
      }
      pushToast(
        writeToast,
        t(isApproval ? "feedback.requestApproved" : "feedback.requestRejected"),
        { kind: "success" },
      );
    } catch (e) {
      console.error(`Failed to ${action} join request:`, e);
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
    handleAcceptRequest: (request: CommunityJoinRequest) =>
      stageRequest(request, "accept"),
    handleRejectRequest: (request: CommunityJoinRequest) =>
      stageRequest(request, "reject"),
    confirmRequest,
    cancelRequest: () => setPendingRequest(null),
  };
}
