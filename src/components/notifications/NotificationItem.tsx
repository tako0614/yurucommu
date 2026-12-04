import { Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { Notification } from "../../types/index.ts";
import { formatRelativeTime } from "../../lib/datetime.ts";
import type { Language, Translate } from "../../lib/i18n.tsx";
import { UserAvatar } from "../UserAvatar.tsx";
import { HeartIcon, ReplyIcon, RepostIcon } from "../icons/SocialIcons.tsx";
import { ArchiveIcon, FollowIcon, MentionIcon } from "./NotificationIcons.tsx";

const FollowRequestIcon = () => (
  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"
    />
  </svg>
);

function targetsStory(notification: Notification): boolean {
  return (
    notification.target_kind === "story" ||
    !!notification.object_ap_id?.includes("/ap/stories/")
  );
}

const getNotificationText = (
  notification: Notification,
  t: Translate,
): JSX.Element => {
  const actorName =
    notification.actor.name || notification.actor.preferred_username;
  switch (notification.type) {
    case "follow":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t("notifications.follow")}
        </>
      );
    case "follow_request":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t("notifications.followRequest")}
        </>
      );
    case "like":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t(
            targetsStory(notification)
              ? "notifications.likeStory"
              : "notifications.like",
          )}
        </>
      );
    case "announce":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t("notifications.repost")}
        </>
      );
    case "mention":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t("notifications.mention")}
        </>
      );
    case "reply":
      return (
        <>
          <span class="font-bold text-white">{actorName}</span>
          {t("notifications.reply")}
        </>
      );
    default:
      return <>{t("notifications.new")}</>;
  }
};

const getNotificationIcon = (
  type: Notification["type"],
): JSX.Element | null => {
  switch (type) {
    case "follow":
      return (
        <div class="p-1 bg-accent rounded-full text-white">
          <FollowIcon />
        </div>
      );
    case "follow_request":
      return (
        <div class="p-1 bg-yellow-500 rounded-full text-white">
          <FollowRequestIcon />
        </div>
      );
    case "like":
      return (
        <div class="p-1 bg-pink-500 rounded-full text-white">
          <HeartIcon class="w-4 h-4" filled stroke={false} />
        </div>
      );
    case "announce":
      return (
        <div class="p-1 bg-green-500 rounded-full text-white">
          <RepostIcon class="w-4 h-4" />
        </div>
      );
    case "mention":
      return (
        <div class="p-1 bg-purple-500 rounded-full text-white">
          <MentionIcon />
        </div>
      );
    case "reply":
      return (
        <div class="p-1 bg-sky-500 rounded-full text-white">
          <ReplyIcon class="w-4 h-4" />
        </div>
      );
    default:
      return null;
  }
};

interface NotificationItemProps {
  notification: Notification;
  archived: boolean;
  archiveBusy: boolean | undefined;
  followRequestBusy: boolean | undefined;
  onNavigate: (target: string) => void;
  onArchive: () => void;
  onFollowRequest: (action: "accept" | "reject") => void;
  t: Translate;
  language: Language;
}

export function NotificationItem(props: NotificationItemProps) {
  const { notification, onNavigate, t } = props;
  const target = notification.target_url;
  return (
    <div
      class={`flex items-start gap-3 px-4 py-3 border-b border-neutral-800 transition-colors ${
        !notification.read ? "bg-accent/10" : ""
      }`}
    >
      <Dynamic
        component={target ? "a" : "div"}
        href={target ?? undefined}
        onClick={
          target
            ? (e: MouseEvent) => {
                if (
                  e.button !== 0 ||
                  e.metaKey ||
                  e.ctrlKey ||
                  e.shiftKey ||
                  e.altKey
                ) {
                  return;
                }
                e.preventDefault();
                onNavigate(target);
              }
            : undefined
        }
        class={`flex items-start gap-3 flex-1 min-w-0 rounded-md hover:bg-neutral-800/50 transition-colors ${
          target ? "cursor-pointer" : ""
        }`}
      >
        <div class="relative shrink-0">
          <UserAvatar
            avatarUrl={notification.actor.icon_url}
            name={
              notification.actor.name || notification.actor.preferred_username
            }
            size={40}
          />
          <span class="absolute -bottom-1 -right-1">
            {getNotificationIcon(notification.type)}
          </span>
        </div>
        <div class="flex-1 min-w-0">
          <p class="text-[15px] text-neutral-400">
            {getNotificationText(notification, t)}
          </p>
          <p class="text-sm text-neutral-500 mt-1">
            {formatRelativeTime(notification.created_at, {
              locale: props.language,
            })}
          </p>
        </div>
      </Dynamic>
      <Show when={!props.archived && notification.type === "follow_request"}>
        <div class="flex gap-2 shrink-0 self-center">
          <button
            type="button"
            onClick={() => props.onFollowRequest("accept")}
            disabled={props.followRequestBusy}
            class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-accent text-white rounded-full transition-colors disabled:opacity-50"
          >
            {t("dm.accept")}
          </button>
          <button
            type="button"
            onClick={() => props.onFollowRequest("reject")}
            disabled={props.followRequestBusy}
            class="min-h-11 md:min-h-0 px-3.5 py-2 md:px-3 md:py-1 text-xs bg-neutral-800 text-neutral-200 rounded-full hover:bg-neutral-700 transition-colors disabled:opacity-50"
          >
            {t("dm.reject")}
          </button>
        </div>
      </Show>
      <button
        type="button"
        onClick={() => props.onArchive()}
        disabled={props.archiveBusy}
        aria-label={t(
          props.archived ? "notifications.unarchive" : "notifications.archive",
        )}
        title={t(
          props.archived ? "notifications.unarchive" : "notifications.archive",
        )}
        class="shrink-0 self-center flex min-h-11 min-w-11 items-center justify-center p-2.5 md:min-h-10 md:min-w-10 rounded-full text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors disabled:opacity-50"
      >
        <ArchiveIcon />
      </button>
    </div>
  );
}
