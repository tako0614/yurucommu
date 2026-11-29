import { createSignal, type Accessor, type Setter } from "solid-js";
import type { useStore } from "solid-jotai";
import {
  ApiError,
  apiPost,
  type CommunityDetail,
  fetchCommunities,
  fetchCommunity,
  getYurucommuApiTransport,
} from "../lib/api.ts";
import { instancesLoadingAtom } from "../atoms/auth.ts";
import { scopeCommunitiesAtom } from "../atoms/scope.ts";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import { classifyWriteFailure } from "../lib/write-outcome.ts";
import type { useI18n } from "../lib/i18n.tsx";
import {
  beginSearchCommunityJoin,
  currentSearchJoinReceipt,
  endSearchCommunityJoin,
  rememberSearchJoinReceipt,
  searchJoinKey,
  searchJoinScopeReadAtom,
  type SearchJoinReceipt,
} from "./searchCommunityJoinRegistry.ts";

type SearchJoinStore = ReturnType<typeof useStore>;
type SettleWhenReady = (
  store: SearchJoinStore,
  sameScope: () => boolean,
  deliver: () => void,
) => Promise<void>;

type SearchCommunityJoinActionsOptions = {
  store: SearchJoinStore;
  communities: Accessor<CommunityDetail[]>;
  setCommunities: Setter<CommunityDetail[]>;
  language: ReturnType<typeof useI18n>["language"];
  t: ReturnType<typeof useI18n>["t"];
  setToasts: ToastWriter;
  isMounted: () => boolean;
  invalidateDiscoverRead: () => void;
  settleWhenReady: SettleWhenReady;
};

// Use the existing API transport and endpoint, but do not turn an unknown 2xx
// body into a joined acknowledgement. The existing development server also
// returns the supported status without a `success` field.
async function requestSearchCommunityJoin(name: string) {
  const response = await apiPost(
    `/api/communities/${encodeURIComponent(name)}/join`,
  );
  const value: unknown = await response.json().catch(() => null);
  const body =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (response.status === 403 && body?.status === "invite_required")
    return "invite_required" as const;
  if (!response.ok)
    throw new ApiError(
      response.status,
      typeof body?.error === "string" ? body.error : "Failed to join community",
    );
  if (
    body &&
    (body.success === undefined || body.success === true) &&
    (body.status === "joined" ||
      body.status === "pending" ||
      body.status === "invite_required")
  )
    return body.status;
  throw new Error("Unrecognized community join acknowledgement");
}

// The route provides its community-list generation and mounted lifetime; join
// orchestration owns the POST, its receipt, the scope refresh and original read.
export function createSearchCommunityJoinActions({
  store,
  communities,
  setCommunities,
  language,
  t,
  setToasts,
  isMounted,
  invalidateDiscoverRead,
  settleWhenReady,
}: SearchCommunityJoinActionsOptions) {
  const [checkingJoinStatus, setCheckingJoinStatus] = createSignal<
    ReadonlySet<string>
  >(new Set());
  const label = (community: CommunityDetail) =>
    community.display_name || community.name;

  const refreshCurrentJoinScopes = async (
    token: symbol,
    sameScope: () => boolean,
    target: { label: string; name: string },
  ) => {
    if (!sameScope() || token !== store.get(searchJoinScopeReadAtom)) return;
    let sameReadScope = sameScope;
    try {
      const transport = getYurucommuApiTransport();
      const path = "/api/communities";
      const url = transport.resolveUrl(path);
      sameReadScope = () => {
        try {
          return (
            sameScope() &&
            getYurucommuApiTransport() === transport &&
            transport.resolveUrl(path) === url
          );
        } catch {
          return false;
        }
      };
      if (!sameReadScope()) return;
      const list = await fetchCommunities();
      await settleWhenReady(store, sameReadScope, () => {
        if (token === store.get(searchJoinScopeReadAtom))
          store.set(scopeCommunitiesAtom, list);
      });
    } catch (error) {
      await settleWhenReady(store, sameReadScope, () => {
        if (token !== store.get(searchJoinScopeReadAtom)) return;
        console.error("Failed to refresh scope communities:", error);
        pushToast(
          setToasts,
          language() === "ja"
            ? `参加後の一覧を更新できません。元のコミュニティを確認してください。 (${target.label} / ${target.name})`
            : `The community list could not be refreshed after joining. Check the original community. (${target.label} / ${target.name})`,
          { kind: "error", timeout: 0 },
        );
      });
    }
  };

  const checkOriginalJoinStatus = async (receipt: SearchJoinReceipt) => {
    const key = searchJoinKey(store, receipt.id);
    if (
      checkingJoinStatus().has(key) ||
      !currentSearchJoinReceipt(store, receipt) ||
      store.get(instancesLoadingAtom)
    )
      return;
    setCheckingJoinStatus((prev) => new Set(prev).add(key));
    let sameReadScope = receipt.sameScope;
    try {
      const transport = getYurucommuApiTransport();
      const path = `/api/communities/${encodeURIComponent(receipt.id)}`;
      const url = transport.resolveUrl(path);
      sameReadScope = () => {
        try {
          return (
            receipt.sameScope() &&
            getYurucommuApiTransport() === transport &&
            transport.resolveUrl(path) === url
          );
        } catch {
          return false;
        }
      };
      if (!sameReadScope() || store.get(instancesLoadingAtom)) return;
      const original = await fetchCommunity(receipt.id);
      await settleWhenReady(store, sameReadScope, () => {
        if (!isMounted() || !currentSearchJoinReceipt(store, receipt)) return;
        if (original.ap_id !== receipt.id)
          throw new Error("Unexpected original community");
        // This public GET can also succeed anonymously or for a different
        // viewer, so its membership fields cannot resolve this actor's outcome.
        pushToast(
          setToasts,
          language() === "ja"
            ? `元の情報を取得しましたが、このアカウントの参加状態は確認できません。ログイン状態と元のコミュニティを確認してください。 (${receipt.label} / ${receipt.name})`
            : `Original details were read, but this account's membership cannot be verified. Check your login and the original community. (${receipt.label} / ${receipt.name})`,
          { kind: "info", timeout: 0 },
        );
      });
    } catch {
      await settleWhenReady(store, sameReadScope, () => {
        if (!isMounted() || !currentSearchJoinReceipt(store, receipt)) return;
        pushToast(
          setToasts,
          language() === "ja"
            ? `元のコミュニティの状態を取得できません。再試行は有効になりません。 (${receipt.label} / ${receipt.name})`
            : `The original community status could not be read. Retry remains disabled. (${receipt.label} / ${receipt.name})`,
          { kind: "error", timeout: 0 },
        );
      });
    } finally {
      if (isMounted())
        setCheckingJoinStatus((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
    }
  };

  const originalJoinReadAria = (receipt: SearchJoinReceipt) =>
    language() === "ja"
      ? `元の情報を取得: ${receipt.label} (${receipt.id})`
      : `Read original details: ${receipt.label} (${receipt.id})`;
  const originalJoinReadBusy = (receipt: SearchJoinReceipt) =>
    checkingJoinStatus().has(searchJoinKey(store, receipt.id));
  const originalJoinReadText = (receipt: SearchJoinReceipt) =>
    originalJoinReadBusy(receipt)
      ? language() === "ja"
        ? "取得中..."
        : "Reading..."
      : language() === "ja"
        ? "元の情報を取得"
        : "Read original details";

  // Keep the original community and session through navigation. A local receipt
  // is only a reminder to check that target, not a durable membership record.
  const handleJoin = async (community: CommunityDetail, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const target = {
      id: community.ap_id,
      name: community.name,
      label: label(community),
    };
    const attempt = beginSearchCommunityJoin(store, target);
    if (!attempt) return;
    try {
      if (!attempt.sameScope() || store.get(instancesLoadingAtom)) return;
      const outcome = await requestSearchCommunityJoin(target.name).then(
        (status) => ({ status }) as const,
        (error: unknown) => ({ error }) as const,
      );
      let refreshJoinedScopes: symbol | null = null;
      await settleWhenReady(store, attempt.sameScope, () => {
        if ("error" in outcome) {
          const rejected = classifyWriteFailure(outcome.error) === "rejected";
          if (!rejected)
            rememberSearchJoinReceipt(
              store,
              attempt,
              target.name,
              "unconfirmed",
            );
          pushToast(
            setToasts,
            rejected
              ? language() === "ja"
                ? `参加は拒否されました。元のコミュニティを確認してください。 (${target.label} / ${target.name})`
                : `The join was rejected. Check the original community. (${target.label} / ${target.name})`
              : language() === "ja"
                ? `参加の結果を確認できません。この画面では再送できません。ログイン状態と元のコミュニティを確認してください。 (${target.label} / ${target.name})`
                : `The join outcome is unconfirmed. Retry is unavailable here. Check your login and the original community. (${target.label} / ${target.name})`,
            { kind: "error", timeout: 0 },
          );
          return;
        }
        if (outcome.status === "invite_required") {
          pushToast(
            setToasts,
            t("discover.inviteOnly").replace("{name}", target.label),
            { kind: "info" },
          );
          return;
        }
        rememberSearchJoinReceipt(store, attempt, target.name, outcome.status);
        // An earlier read must not replace the acknowledgement. Only update
        // the exact row which initiated it, not a newer object for the same id.
        invalidateDiscoverRead();
        if (outcome.status === "joined") {
          refreshJoinedScopes = Symbol();
          store.set(searchJoinScopeReadAtom, refreshJoinedScopes);
        }
        if (!isMounted() || !communities().includes(community)) {
          pushToast(
            setToasts,
            language() === "ja"
              ? `参加操作は受け付けられました。元のコミュニティで現在の状態を確認してください。 (${target.label} / ${target.name})`
              : `The join request was accepted. Check the original community for its current state. (${target.label} / ${target.name})`,
            { kind: "info", timeout: 0 },
          );
          return;
        }
        setCommunities((prev) =>
          prev.map((item) =>
            item !== community
              ? item
              : outcome.status === "joined"
                ? {
                    ...item,
                    is_member: true,
                    member_role: "member",
                    join_status: null,
                    member_count: item.member_count + 1,
                  }
                : { ...item, join_status: "pending" },
          ),
        );
        pushToast(
          setToasts,
          t(
            outcome.status === "joined"
              ? "discover.joined"
              : "discover.requested",
          ).replace("{name}", target.label),
          { kind: outcome.status === "joined" ? "success" : "info" },
        );
      });
      if (refreshJoinedScopes !== null)
        await refreshCurrentJoinScopes(
          refreshJoinedScopes,
          attempt.sameScope,
          target,
        );
    } finally {
      endSearchCommunityJoin(store, attempt);
    }
  };

  return {
    checkingJoinStatus,
    refreshCurrentJoinScopes,
    checkOriginalJoinStatus,
    originalJoinReadAria,
    originalJoinReadBusy,
    originalJoinReadText,
    handleJoin,
  };
}
