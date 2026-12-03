import { createMemo, For, onCleanup, Show, type Component } from "solid-js";
import { A } from "@solidjs/router";
import { useAtomValue, type useStore } from "solid-jotai";
import {
  actorAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import type { ToastWriter } from "../atoms/toast.ts";
import { EmptyState } from "../components/EmptyState.tsx";
import { InlineErrorRetry } from "../components/InlineErrorRetry.tsx";
import type { useI18n } from "../lib/i18n.tsx";
import {
  hasOtherSearchJoinWithName,
  missingSearchJoinOriginals,
  pendingSearchJoinOriginalsAtom,
  pendingSearchJoinsAtom,
  searchJoinKey,
  searchJoinReceiptsAtom,
  searchJoinReceipt,
  searchJoinScopeAtom,
} from "./searchCommunityJoinRegistry.ts";
import { createSearchCommunityJoinActions } from "./searchCommunityJoinActions.ts";
import { useSearchCommunityDiscovery } from "./useSearchCommunityDiscovery.ts";

interface SearchCommunityDiscoverySectionOptions {
  store: ReturnType<typeof useStore>;
  t: ReturnType<typeof useI18n>["t"];
  language: ReturnType<typeof useI18n>["language"];
  setToasts: ToastWriter;
  instancesLoading: () => boolean;
  emptyIcon: Component;
}

export function createSearchCommunityDiscoverySection({
  store,
  t,
  language,
  setToasts,
  instancesLoading,
  emptyIcon: EmptyIcon,
}: SearchCommunityDiscoverySectionOptions) {
  const currentActor = useAtomValue(actorAtom);
  const currentInstance = useAtomValue(selectedInstanceIdAtom);
  const currentHostedUser = useAtomValue(hostedUserAtom);
  const pendingJoins = useAtomValue(pendingSearchJoinsAtom);
  const pendingJoinOriginals = useAtomValue(pendingSearchJoinOriginalsAtom);
  const joinReceipts = useAtomValue(searchJoinReceiptsAtom);
  const joinScope = useAtomValue(searchJoinScopeAtom);
  let mounted = true;
  const {
    communities,
    communitiesError,
    applyJoinAcknowledgement,
    invalidateDiscoverRead,
    updateDiscoveryScope,
    refreshDiscoverCommunities,
  } = useSearchCommunityDiscovery({
    store,
    isMounted: () => mounted,
    t,
  });
  const isJoinPending = (id: string) => {
    currentActor();
    currentInstance();
    currentHostedUser();
    return pendingJoins().has(searchJoinKey(store, id));
  };
  const joinReceipt = (id: string) => {
    currentActor();
    currentInstance();
    currentHostedUser();
    return searchJoinReceipt(joinReceipts(), searchJoinKey(store, id));
  };
  const hasOtherJoinWithName = (id: string, name: string) => {
    joinScope();
    return hasOtherSearchJoinWithName(
      pendingJoinOriginals(),
      joinReceipts(),
      id,
      name,
    );
  };
  // A public list response does not identify its viewer. Keep an in-flight or
  // unresolved original visible even if that response says it is a member.
  const discoverCommunities = createMemo(() =>
    communities().filter((community) => {
      const receipt = joinReceipt(community.ap_id);
      if (receipt?.status === "joined")
        return !community.is_member && !isJoinPending(community.ap_id);
      return (
        !community.is_member || isJoinPending(community.ap_id) || !!receipt
      );
    }),
  );
  const missingJoinOriginals = createMemo(() => {
    joinScope();
    return missingSearchJoinOriginals(
      pendingJoinOriginals(),
      joinReceipts(),
      new Set(communities().map((community) => community.ap_id)),
    );
  });
  onCleanup(() => {
    mounted = false;
    invalidateDiscoverRead();
  });
  const {
    checkOriginalJoinStatus,
    originalJoinReadAria,
    originalJoinReadBusy,
    originalJoinReadText,
    handleJoin,
  } = createSearchCommunityJoinActions({
    store,
    applyJoinAcknowledgement,
    language,
    t,
    setToasts,
    isMounted: () => mounted,
  });

  // Discovery can leave the DOM while search results are visible. The route
  // keeps the reads and join receipts alive for when this panel is shown again.
  const Panel = () => (
    <>
      {/* Communities Discover — non-member communities with one-tap
            join. Joining an open community lands you in it as a new
            ScopeBar pill. */}
      <div class="px-4 pt-4 pb-2">
        <h2 class="text-lg font-bold text-white">{t("discover.title")}</h2>
        <p class="text-sm text-neutral-500 mt-0.5">{t("discover.subtitle")}</p>
      </div>
      <For each={missingJoinOriginals()}>
        {(original) => (
          <div
            role="status"
            class="mx-4 my-2 rounded-lg border border-neutral-700 p-3 text-sm text-neutral-300"
          >
            <p>
              {language() === "ja"
                ? "一覧に表示されていない元の参加操作"
                : "Original join not shown in the list"}
            </p>
            <p class="break-all font-medium text-white">
              {original.label} ({original.name})
            </p>
            <p class="break-all text-xs text-neutral-400">{original.id}</p>
            <p>
              {original.status === "in-flight"
                ? language() === "ja"
                  ? "参加処理中・再送不可"
                  : "Join in progress; retry unavailable"
                : original.status === "pending"
                  ? language() === "ja"
                    ? "申請を受け付けました。現在の状態は未確認です。"
                    : "Request accepted; current status unverified."
                  : language() === "ja"
                    ? "結果未確認・再送不可"
                    : "Unconfirmed; retry unavailable"}
            </p>
            <Show when={joinReceipt(original.id)}>
              {(receipt) => (
                <button
                  type="button"
                  aria-label={originalJoinReadAria(receipt())}
                  disabled={
                    instancesLoading() || originalJoinReadBusy(receipt())
                  }
                  onClick={() => void checkOriginalJoinStatus(receipt())}
                  class="w-fit shrink-0 rounded-full border border-neutral-700 px-4 py-1.5 text-sm font-medium text-neutral-300"
                >
                  {originalJoinReadText(receipt())}
                </button>
              )}
            </Show>
          </div>
        )}
      </For>
      <Show
        when={discoverCommunities().length > 0}
        fallback={
          <div class="px-4 pb-4">
            <Show
              when={!communitiesError()}
              fallback={
                <InlineErrorRetry
                  message={communitiesError()!}
                  retryLabel={t("common.retry")}
                  onRetry={refreshDiscoverCommunities}
                />
              }
            >
              <Show when={missingJoinOriginals().length === 0}>
                <EmptyState
                  icon={<EmptyIcon />}
                  title={t("discover.empty")}
                  hint={t("discover.emptyHint")}
                />
              </Show>
            </Show>
          </div>
        }
      >
        <For each={discoverCommunities()}>
          {(community) => (
            /* The row link and the join button are SIBLINGS — a
                 <button> nested inside an <A> is invalid interactive
                 nesting and breaks SR/keyboard focus order. */
            <div class="flex items-center gap-3 px-4 py-3 border-b border-neutral-800 hover:bg-neutral-800/40 transition-colors">
              <A
                href={`/groups/${community.name}`}
                class="flex min-w-0 flex-1 items-center gap-3"
              >
                <div class="w-12 h-12 rounded-full bg-neutral-800 flex items-center justify-center overflow-hidden shrink-0">
                  <Show
                    when={community.icon_url}
                    fallback={
                      <span class="text-lg font-medium text-white">
                        {(community.display_name || community.name)
                          .charAt(0)
                          .toUpperCase()}
                      </span>
                    }
                  >
                    <img
                      src={community.icon_url ?? undefined}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      class="w-full h-full object-cover"
                    />
                  </Show>
                </div>
                <div class="flex-1 min-w-0">
                  <div class="font-bold text-white truncate">
                    {community.display_name || community.name}
                  </div>
                  <Show when={community.summary}>
                    <div class="text-sm text-neutral-400 truncate mt-0.5">
                      {community.summary}
                    </div>
                  </Show>
                  <div class="text-xs text-neutral-500 mt-0.5">
                    {t("community.members").replace(
                      "{count}",
                      String(community.member_count ?? 0),
                    )}
                  </div>
                </div>
              </A>
              <Show
                when={!hasOtherJoinWithName(community.ap_id, community.name)}
                fallback={
                  <span class="max-w-40 text-right text-xs text-neutral-400">
                    {language() === "ja"
                      ? "同名の元の参加操作が残っているため再送できません。"
                      : "An earlier join with this name prevents a resend."}
                  </span>
                }
              >
                <Show
                  when={joinReceipt(community.ap_id)}
                  fallback={
                    <Show
                      when={community.join_status === "pending"}
                      fallback={
                        <button
                          type="button"
                          onClick={(e) => handleJoin(community, e)}
                          disabled={
                            instancesLoading() || isJoinPending(community.ap_id)
                          }
                          class="min-h-11 md:min-h-0 px-4 py-1.5 bg-accent text-white font-medium rounded-full transition-colors text-sm shrink-0 disabled:opacity-50"
                        >
                          {isJoinPending(community.ap_id)
                            ? t("discover.joining")
                            : t("discover.join")}
                        </button>
                      }
                    >
                      <span class="px-4 py-1.5 border border-neutral-700 text-neutral-400 font-medium rounded-full text-sm shrink-0">
                        {t("groups.pending")}
                      </span>
                    </Show>
                  }
                >
                  {(receipt) => (
                    <div class="flex flex-col items-end gap-1 shrink-0">
                      <Show when={receipt().status === "unconfirmed"}>
                        <span class="text-xs text-neutral-400 text-right">
                          {language() === "ja"
                            ? "結果未確認・再送不可"
                            : "Unconfirmed; retry unavailable"}
                        </span>
                      </Show>
                      <Show when={receipt().status === "pending"}>
                        <span class="max-w-40 text-xs text-neutral-400 text-right">
                          {language() === "ja"
                            ? "申請を受け付けました。現在の状態は未確認です。"
                            : "Request accepted; current status unverified."}
                        </span>
                      </Show>
                      <Show when={receipt().status === "joined"}>
                        <span class="max-w-40 text-xs text-neutral-400 text-right">
                          {language() === "ja"
                            ? "前回の参加は受け付けました。現在の状態は未確認です。"
                            : "Previous join was accepted; current status unverified."}
                        </span>
                        <button
                          type="button"
                          disabled={
                            instancesLoading() || isJoinPending(community.ap_id)
                          }
                          onClick={(e) => handleJoin(community, e)}
                          class="min-h-11 md:min-h-0 rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                        >
                          {language() === "ja" ? "もう一度参加" : "Join again"}
                        </button>
                      </Show>
                      <button
                        type="button"
                        aria-label={originalJoinReadAria(receipt())}
                        disabled={
                          instancesLoading() || originalJoinReadBusy(receipt())
                        }
                        onClick={() => void checkOriginalJoinStatus(receipt())}
                        class="w-fit shrink-0 rounded-full border border-neutral-700 px-4 py-1.5 text-sm font-medium text-neutral-300"
                      >
                        {originalJoinReadText(receipt())}
                      </button>
                    </div>
                  )}
                </Show>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </>
  );

  return {
    Panel,
    communities,
    refreshDiscoverCommunities,
    updateDiscoveryScope,
  };
}
