import { For, Show } from "solid-js";
import type { CommunityJoinRequest } from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";
import { UserAvatar } from "../UserAvatar.tsx";

interface CommunityJoinRequestsSectionProps {
  canManage: boolean;
  loadingRequests: boolean;
  joinRequests: CommunityJoinRequest[];
  requestAction: Record<string, boolean>;
  onAcceptRequest: (request: CommunityJoinRequest) => void;
  onRejectRequest: (request: CommunityJoinRequest) => void;
  t: Translate;
}

export function CommunityJoinRequestsSection(
  props: CommunityJoinRequestsSectionProps,
) {
  return (
    <Show when={props.canManage}>
      <div class="border-b border-neutral-800">
        <div class="px-4 py-3">
          <div class="text-sm font-semibold text-neutral-400">
            {props.t("members.joinRequests")}
          </div>
        </div>
        <Show
          when={!props.loadingRequests}
          fallback={
            <div class="px-4 pb-4 text-sm text-neutral-500">
              {props.t("common.loading")}
            </div>
          }
        >
          <Show
            when={props.joinRequests.length > 0}
            fallback={
              <div class="px-4 pb-4 text-sm text-neutral-500">
                {props.t("members.noPendingRequests")}
              </div>
            }
          >
            {/* 承認 / 拒否 are described by whose request they answer:
                repeated per row, they did not say. */}
            <For each={props.joinRequests}>
              {(request, index) => (
                <div class="flex items-center gap-3 px-4 py-3 border-t border-neutral-800">
                  <UserAvatar
                    avatarUrl={request.icon_url}
                    name={request.name || request.preferred_username}
                    size={40}
                    decorative
                  />
                  <div class="flex-1 min-w-0">
                    <div
                      id={`community-request-name-${index()}`}
                      class="font-semibold text-white truncate"
                    >
                      {request.name || request.preferred_username}
                    </div>
                    <div class="text-sm text-neutral-500 truncate">
                      @{request.username}
                    </div>
                  </div>
                  <div class="flex gap-2">
                    <button
                      type="button"
                      aria-describedby={`community-request-name-${index()}`}
                      onClick={() => props.onAcceptRequest(request)}
                      disabled={props.requestAction[request.ap_id]}
                      class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-accent text-white rounded-full transition-colors disabled:opacity-50"
                    >
                      {props.t("dm.accept")}
                    </button>
                    <button
                      type="button"
                      aria-describedby={`community-request-name-${index()}`}
                      onClick={() => props.onRejectRequest(request)}
                      disabled={props.requestAction[request.ap_id]}
                      class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-neutral-800 text-neutral-200 rounded-full hover:bg-neutral-700 transition-colors disabled:opacity-50"
                    >
                      {props.t("dm.reject")}
                    </button>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </Show>
  );
}
