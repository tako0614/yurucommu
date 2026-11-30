import { createEffect, For, on, Show } from "solid-js";
import { A } from "@solidjs/router";
import type { CommunityMember } from "../../lib/api.ts";
import { UserAvatar } from "../UserAvatar.tsx";
import type { Translate } from "../../lib/i18n.tsx";

interface CommunityMembersPanelProps {
  members: CommunityMember[];
  canManage: boolean;
  isOwner: boolean;
  memberActionError: string | null;
  updatingMemberRole: Record<string, boolean>;
  actorApId: string;
  removingMember: Record<string, boolean>;
  onUpdateMemberRole: (
    member: CommunityMember,
    role: "owner" | "moderator" | "member",
  ) => void;
  onRemoveMember: (member: CommunityMember) => void;
  t: Translate;
}

export function CommunityMembersPanel(props: CommunityMembersPanelProps) {
  // The owner changes another member's role with a select in that row.
  const roleSelectShown = (member: CommunityMember) =>
    props.isOwner && member.ap_id !== props.actorApId;

  // Keyboard focus through a role change and a removal. A saved role
  // re-creates its row (a new member object), and a removal drops the row,
  // so the focused control went away and focus fell to <body>. Focus comes
  // back to the new row's select, or to the row now in the removed one's
  // place, but only if it is still nowhere.
  const focusIsLost = () => {
    const active = document.activeElement;
    return !active || active === document.body || !active.isConnected;
  };
  let refocusRoleFor: string | null = null;
  // Whose 削除 was pressed, not a row index: another removal or a refetch can
  // drop or shift rows while this one is in flight, and only this member's
  // own removal (or its failure) spends the marker.
  let refocusRemovalOf: string | null = null;
  createEffect(
    on(
      () => props.members.map((member) => member.ap_id),
      (ids, previous) => {
        const removed = refocusRemovalOf;
        if (!previous || removed === null || ids.includes(removed)) return;
        refocusRemovalOf = null;
        const at = previous.indexOf(removed);
        if (at === -1 || ids.length === 0) return;
        // The row now in its place: the members above it that are still here.
        const place = previous.slice(0, at).filter((id) => ids.includes(id));
        queueMicrotask(() => {
          if (!focusIsLost()) return;
          document
            .querySelector<HTMLElement>(
              `[data-member-row="${Math.min(place.length, ids.length - 1)}"] a`,
            )
            ?.focus();
        });
      },
    ),
  );
  return (
    <>
      <Show when={props.memberActionError}>
        <div role="alert" class="px-4 py-2 text-sm text-red-400 bg-red-500/10">
          {props.memberActionError}
        </div>
      </Show>
      <Show
        when={props.members.length > 0}
        fallback={
          <div class="p-8 text-center text-neutral-500">
            {props.t("members.noMembers")}
          </div>
        }
      >
        {/* The row is not one link any more: the role select and 削除 sat
            inside the profile link (interactive content in <a> is invalid,
            and the link read 「Akari … Akari をコミュニティから削除しますか？」).
            The link is the avatar and name; the controls follow it. */}
        <For each={props.members}>
          {(member, index) => {
            const nameId = () => `community-member-name-${index()}`;
            // A marker set for this row is spent once its save or removal
            // settles without the row going away (a failed request), so it
            // cannot move focus later on some unrelated re-render. (A
            // cancelled owner promotion or removal never starts a request and
            // leaves its marker; it only acts while focus is lost, landing on
            // this member's select or the row after this member.)
            createEffect(
              on(
                () => props.updatingMemberRole[member.ap_id],
                (saving, wasSaving) => {
                  if (wasSaving && !saving && refocusRoleFor === member.ap_id)
                    queueMicrotask(() => {
                      if (refocusRoleFor === member.ap_id)
                        refocusRoleFor = null;
                    });
                },
              ),
            );
            createEffect(
              on(
                () => props.removingMember[member.ap_id],
                (removing, wasRemoving) => {
                  if (
                    wasRemoving &&
                    !removing &&
                    refocusRemovalOf === member.ap_id
                  )
                    queueMicrotask(() => {
                      if (refocusRemovalOf === member.ap_id)
                        refocusRemovalOf = null;
                    });
                },
              ),
            );
            return (
              // The row's padding belongs to the link, so a tap on it still
              // opens the profile as it did when the whole row was the link.
              <div
                data-member-row={index()}
                class="flex items-center gap-3 pr-4 hover:bg-neutral-800/40 transition-colors"
              >
                <A
                  href={`/profile/${encodeURIComponent(member.ap_id)}`}
                  class="focus-inset flex min-w-0 flex-1 items-center gap-3 py-3 pl-4"
                >
                  {/* Decorative: the name follows as text, so the link
                      read the name twice. */}
                  <UserAvatar
                    avatarUrl={member.icon_url}
                    name={member.name || member.preferred_username}
                    size={48}
                    decorative
                  />
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-2">
                      <span id={nameId()} class="font-bold text-white truncate">
                        {member.name || member.preferred_username}
                      </span>
                      {/* One line, never squeezed into a column; left out
                          where the owner's role select already shows it. */}
                      <Show when={!roleSelectShown(member)}>
                        <Show when={member.role === "owner"}>
                          <span class="shrink-0 whitespace-nowrap px-1.5 py-0.5 text-xs bg-yellow-500/20 text-yellow-400 rounded">
                            {props.t("members.owner")}
                          </span>
                        </Show>
                        <Show when={member.role === "moderator"}>
                          <span class="shrink-0 whitespace-nowrap px-1.5 py-0.5 text-xs bg-accent-soft text-accent rounded">
                            {props.t("members.moderator")}
                          </span>
                        </Show>
                      </Show>
                    </div>
                    <div class="text-neutral-500 truncate">
                      @{member.username}
                    </div>
                  </div>
                </A>
                <Show when={roleSelectShown(member)}>
                  <select
                    ref={(el) => {
                      if (refocusRoleFor !== member.ap_id) return;
                      refocusRoleFor = null;
                      queueMicrotask(() => {
                        if (el.isConnected && focusIsLost()) el.focus();
                      });
                    }}
                    value={member.role}
                    aria-label={props
                      .t("members.changeRole")
                      .replace(
                        "{name}",
                        member.name || member.preferred_username,
                      )}
                    // The select shows the saved role: back to it at once,
                    // and to the new one when the row updates on success. A
                    // cancelled owner promotion or a failed save left the
                    // picked role showing, and the badge is not shown here.
                    // Not disabled while saving (that dropped keyboard focus to
                    // <body>): aria-disabled and dimmed, and a pick then is
                    // refused.
                    onChange={(e) => {
                      const next = e.currentTarget.value as
                        "owner" | "moderator" | "member";
                      e.currentTarget.value = member.role;
                      if (props.updatingMemberRole[member.ap_id]) return;
                      if (e.currentTarget.matches(":focus"))
                        refocusRoleFor = member.ap_id;
                      props.onUpdateMemberRole(member, next);
                    }}
                    aria-disabled={
                      props.updatingMemberRole[member.ap_id]
                        ? "true"
                        : undefined
                    }
                    // Dimmed by colour, not opacity, so the focus ring keeps
                    // its full strength while saving.
                    class={`shrink-0 min-h-11 md:min-h-0 bg-neutral-900 border text-xs rounded-lg px-2 py-2 md:py-1.5 ${
                      props.updatingMemberRole[member.ap_id]
                        ? "border-neutral-800 text-neutral-500"
                        : "border-neutral-700 text-white"
                    }`}
                  >
                    <option value="member">{props.t("members.member")}</option>
                    <option value="moderator">
                      {props.t("members.moderator")}
                    </option>
                    <option value="owner">{props.t("members.owner")}</option>
                  </select>
                </Show>
                {/* Remove (kick): an owner may remove anyone else; a moderator
                    only plain members — the backend refuses a moderator
                    removing a manager (403 "Owner role required to remove a
                    manager"), which the button used to offer. Never shown for
                    self (use leave). Named by its visible 削除, described by
                    the member's name (its name used to be the confirmation
                    question); a 32px tap target instead of 24x16. */}
                <Show
                  when={
                    props.canManage &&
                    member.ap_id !== props.actorApId &&
                    (props.isOwner || member.role === "member")
                  }
                >
                  <button
                    type="button"
                    aria-describedby={nameId()}
                    // Not disabled while removing, for the same reason as the
                    // select: the confirm hands focus back to it, and a
                    // disabled button dropped it to <body> (and kept it there
                    // on a failure). A press meanwhile is refused.
                    onClick={() => {
                      if (props.removingMember[member.ap_id]) return;
                      refocusRemovalOf = member.ap_id;
                      props.onRemoveMember(member);
                    }}
                    aria-disabled={
                      props.removingMember[member.ap_id] ? "true" : undefined
                    }
                    class={`-my-1 -mr-2.5 flex min-h-11 min-w-11 items-center justify-center shrink-0 rounded-lg px-2.5 py-2 text-xs md:min-h-0 md:min-w-0 ${
                      props.removingMember[member.ap_id]
                        ? "text-rose-400/50"
                        : "text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
                    }`}
                  >
                    {props.t("members.remove")}
                  </button>
                </Show>
              </div>
            );
          }}
        </For>
      </Show>
    </>
  );
}
