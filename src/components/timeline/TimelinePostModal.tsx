import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  For,
  Index,
  Show,
} from "solid-js";
import type { Actor } from "../../types/index.ts";
import { UserAvatar } from "../UserAvatar.tsx";
import { CloseIcon, CloseIconLarge, ImageIcon } from "./TimelineIcons.tsx";
import type { PostVisibility } from "../../atoms/post-draft.ts";
import type { InhabitedScope } from "../../atoms/scope.ts";
import { EmojiPicker } from "../story/EmojiPicker.tsx";
import { ConfirmSheet } from "../ConfirmSheet.tsx";
import { isComposingKey } from "../../lib/ime.ts";
import { submitShortcutLabel } from "../../lib/shortcuts.ts";
import { useDialog } from "../../lib/useDialog.ts";
import { useI18n } from "../../lib/i18n.tsx";
import {
  mediaNeedsReupload,
  type UploadedMedia,
} from "../../lib/staged-media.ts";

// Mirrors the backend MAX_POST_CONTENT_LENGTH (posts/transformers.ts). The
// server stays the authority; this only powers the counter + a local submit
// gate so an over-length post is caught before the round-trip.
const MAX_CONTENT_LENGTH = 5000;

// Mirrors the backend summary (content warning) limit. Like MAX_CONTENT_LENGTH
// this only powers the local counter + submit gate; the server stays the
// authority.
const MAX_SUMMARY_LENGTH = 500;

export type DraftRecoveryControls = {
  notice: string | null;
  legacyDraft: { exportDraft: () => void; error: string | null } | null;
} & (
  | { kind: "ready" }
  | {
      kind: "required";
      save: () => void;
      reload: () => void;
      keepAndClose: () => void;
    }
);

interface TimelinePostModalProps {
  isOpen: boolean;
  actor: Actor;
  // Posting is always personal (a post goes to your reach). `scope` is only
  // used to render the reach line; callers pass PERSONAL_SCOPE.
  scope: InhabitedScope;
  postContent: string;
  onPostContentChange: (value: string) => void;
  postSummary: string;
  onPostSummaryChange: (value: string) => void;
  postVisibility: PostVisibility;
  onPostVisibilityChange: (value: PostVisibility) => void;
  placeholder: string;
  submitLabel: string;
  submittingLabel: string;
  onClose: () => void;
  onSubmitSuccess: () => void;
  canEditDraft: boolean;
  draftRecovery: DraftRecoveryControls;
  // True means the acknowledged composition can safely close. A successful
  // earlier post may leave a newer observed draft open instead.
  onSubmit: () => Promise<boolean>;
  posting: boolean;
  onFileSelect: (
    event: InputEvent & { currentTarget: HTMLInputElement },
  ) => void;
  uploadedMedia: UploadedMedia[];
  onRemoveMedia: (index: number) => void;
  onReuploadMedia: (index: number) => void;
  onMediaAltChange: (index: number, alt: string) => void;
  uploading: boolean;
  uploadError: string | null;
  submitError: string | null;
}

// Composer visibility options. "direct" is intentionally absent: a DM is not a
// post, so the composer never offers it. The personal-scope audience is the
// only place this select appears; a community scope binds the audience to the
// community (members) and hides the select.
const VISIBILITY_OPTIONS: {
  value: PostVisibility;
  labelKey:
    | "posts.visibilityPublic"
    | "posts.visibilityUnlisted"
    | "posts.visibilityFollowers";
}[] = [
  { value: "public", labelKey: "posts.visibilityPublic" },
  { value: "unlisted", labelKey: "posts.visibilityUnlisted" },
  { value: "followers", labelKey: "posts.visibilityFollowers" },
];

const ChevronDownIcon = () => (
  <svg
    class="h-4 w-4 shrink-0 text-neutral-400"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={2}
      d="M19 9l-7 7-7-7"
    />
  </svg>
);

export function TimelinePostModal(props: TimelinePostModalProps) {
  const { t } = useI18n();
  const [showCw, setShowCw] = createSignal(false);
  const [showEmoji, setShowEmoji] = createSignal(false);
  const [now, setNow] = createSignal(Date.now());
  // The deadline may pass while the modal stays open. The atom repeats this
  // check at click time, independently of this display refresh.
  createEffect(() => {
    if (!props.isOpen || !props.uploadedMedia.some((item) => item.expires_at))
      return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
  });
  const requiresReupload = (media: UploadedMedia) =>
    mediaNeedsReupload(media, now());
  // Discard-confirm gate: shown when a dirty composer is closed via Escape /
  // backdrop / the header close button, so an in-progress draft is never lost
  // on a stray tap.
  const [showDiscard, setShowDiscard] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let cwInputRef: HTMLInputElement | undefined;
  let emojiPanelRef: HTMLDivElement | undefined;
  let emojiToggleRef: HTMLButtonElement | undefined;

  // The composer holds unsent work worth confirming before discarding.
  const isDirty = () =>
    props.postContent.trim().length > 0 ||
    props.postSummary.trim().length > 0 ||
    props.uploadedMedia.length > 0;

  // Length gate mirrors the server limit; trimmed to match what is actually
  // submitted (createPost trims before sending).
  const contentLength = () => props.postContent.trim().length;
  const summaryLength = () => props.postSummary.trim().length;
  const contentOverLimit = () => contentLength() > MAX_CONTENT_LENGTH;
  const summaryOverLimit = () => summaryLength() > MAX_SUMMARY_LENGTH;
  const overLimit = () => contentOverLimit() || summaryOverLimit();

  const requiredRecovery = () => {
    const recovery = props.draftRecovery;
    return recovery.kind === "required" ? recovery : null;
  };
  const canSubmit = createMemo(
    () =>
      (props.postContent.trim().length > 0 || props.uploadedMedia.length > 0) &&
      !props.posting &&
      !props.uploading &&
      !requiredRecovery() &&
      !props.uploadedMedia.some(requiresReupload) &&
      !overLimit(),
  );

  // Close request: confirm first when there is unsent content, otherwise close
  // straight away. Used by Escape, the backdrop, and the header close button.
  const requestClose = () => {
    if (props.posting || props.uploading || requiredRecovery()) return;
    if (isDirty()) {
      setShowDiscard(true);
      return;
    }
    props.onClose();
  };

  const confirmDiscard = () => {
    if (props.posting || props.uploading || requiredRecovery()) return;
    setShowDiscard(false);
    props.onClose();
  };

  // Escape / focus-trap / scroll-lock via the shared dialog primitive. Escape
  // routes through requestClose so a dirty draft triggers the discard confirm.
  // It stays registered while that confirm is up (the stack gives the confirm
  // Escape and Tab first): unregistering ran this dialog's focus restore under
  // the confirm, and 破棄 then left focus on <body> instead of the opener.
  useDialog({
    isOpen: () => props.isOpen,
    // An open emoji picker closes first, back to its button: Escape went
    // straight to 「下書きを破棄しますか？」.
    onClose: () => {
      if (showEmoji()) {
        setShowEmoji(false);
        emojiToggleRef?.focus();
        return;
      }
      requestClose();
    },
    container: () => dialogRef,
    // Land focus on the textarea so the composer is type-ready on open, rather
    // than stealing focus to the header close (X) button.
    initialFocus: () => textareaRef,
  });

  // Belt-and-suspenders: focus the textarea on open. useDialog's initialFocus
  // (above) is the canonical path, but this guarantees the composer is
  // type-ready even if focus would otherwise settle on the header close button.
  createEffect(() => {
    if (props.isOpen && !showDiscard()) {
      queueMicrotask(() => textareaRef?.focus());
    }
  });

  // When the CW or emoji panel is toggled open, move focus into the newly
  // shown control so keyboard users land on it without an extra Tab.
  createEffect(() => {
    if (showCw()) queueMicrotask(() => cwInputRef?.focus());
  });
  createEffect(() => {
    if (showEmoji()) {
      queueMicrotask(() => {
        // Bring the grid, not just its first chip, into view on a short
        // screen.
        emojiPanelRef?.scrollIntoView({ block: "nearest" });
        // The first Tab stop: the selected category, not the picker's
        // scroll containers (tabindex -1, kept out of Firefox's Tab order).
        const first = emojiPanelRef?.querySelector<HTMLElement>(
          'button:not([tabindex="-1"])',
        );
        first?.focus({ preventScroll: true });
      });
    }
  });

  // Reach line — reflects the selected visibility so it never under-states a
  // default-public post.
  const reach = () => {
    switch (props.postVisibility) {
      case "unlisted":
        return t("compose.reachUnlisted");
      case "followers":
        return t("compose.reachFollowers");
      case "direct":
        return t("compose.reachDirect");
      default:
        return t("compose.reachPublic");
    }
  };

  // Insert an emoji at the current caret position in the post textarea.
  const insertEmoji = (emoji: string) => {
    if (props.posting) return;
    const el = textareaRef;
    const current = props.postContent;
    if (!el) {
      props.onPostContentChange(current + emoji);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next = current.slice(0, start) + emoji + current.slice(end);
    props.onPostContentChange(next);
    // Restore caret just after the inserted emoji, without scrolling the
    // picker away on a short screen (the next pick is often right below).
    queueMicrotask(() => {
      el.focus({ preventScroll: true });
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <Show when={props.isOpen}>
      <div
        class="fixed inset-0 bg-black/70 flex items-start justify-center z-50 p-4 pt-12"
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-busy={props.posting || props.uploading}
          aria-label={props.placeholder}
          // Header and toolbar stay put; only what is between them (a draft
          // notice and the content) scrolls. With the emoji picker open on a
          // 320px phone the whole card scrolled and the toolbar (image /
          // emoji / CW) sat below the screen's edge.
          class="bg-neutral-900 w-full max-w-lg max-h-[calc(100dvh-4rem)] flex flex-col overflow-hidden rounded-2xl border border-neutral-800"
        >
          {/* Modal Header */}
          <div class="flex shrink-0 items-center justify-between px-4 py-3 border-b border-neutral-800">
            <button
              type="button"
              onClick={requestClose}
              disabled={
                props.posting || props.uploading || requiredRecovery() !== null
              }
              aria-label={t("common.close")}
              class="-ml-2 flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 md:min-h-0 md:min-w-0 text-white transition-colors hover:bg-neutral-800 hover:text-neutral-300 disabled:opacity-50"
            >
              <CloseIconLarge />
            </button>
            <div class="flex items-center gap-3">
              {/* Character counter; turns red and gates submit when over the
                  server limit. */}
              <span
                class={`text-xs tabular-nums ${
                  contentOverLimit() ? "text-red-500" : "text-neutral-500"
                }`}
              >
                {t("posts.charCount")
                  .replace("{count}", String(contentLength()))
                  .replace("{max}", String(MAX_CONTENT_LENGTH))}
              </span>
              <button
                type="button"
                onClick={async () => {
                  if (!canSubmit()) return;
                  const canClose = await props.onSubmit();
                  if (canClose) {
                    props.onSubmitSuccess();
                  }
                }}
                disabled={!canSubmit()}
                class="min-h-11 md:min-h-0 px-4 py-1.5 bg-accent disabled:bg-neutral-700 disabled:text-neutral-500 rounded-full font-bold text-sm transition-colors"
              >
                {props.posting ? props.submittingLabel : props.submitLabel}
              </button>
            </div>
          </div>

          <div class="min-h-0 overflow-y-auto">
            {/* In the scrolling part: the recovery notice can be taller than a
              short screen, and its buttons are the only way on. */}
            <Show when={props.draftRecovery.legacyDraft}>
              {(legacyDraft) => (
                <div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
                  <p>{t("compose.legacyDraftNotice")}</p>
                  <button
                    type="button"
                    class="mt-2 min-h-[44px] font-semibold underline"
                    onClick={() => legacyDraft().exportDraft()}
                  >
                    {t("compose.exportLegacyDraft")}
                  </button>
                  <Show when={legacyDraft().error}>
                    <p role="alert">{legacyDraft().error}</p>
                  </Show>
                </div>
              )}
            </Show>
            <Show when={props.draftRecovery.notice}>
              <div class="px-4 pt-4">
                <p role="status" class="text-sm text-amber-300">
                  {props.draftRecovery.notice}
                </p>
                <Show when={requiredRecovery()}>
                  {(recovery) => (
                    <div class="mt-3 space-y-2">
                      <label class="block text-sm text-neutral-300">
                        {t("compose.retainedContent")}
                        <textarea
                          readonly
                          value={props.postContent}
                          class="mt-1 w-full rounded bg-neutral-950 p-2 text-white"
                        />
                      </label>
                      <label class="block text-sm text-neutral-300">
                        {t("compose.retainedSummary")}
                        <textarea
                          readonly
                          value={props.postSummary}
                          class="mt-1 w-full rounded bg-neutral-950 p-2 text-white"
                        />
                      </label>
                      <p class="text-sm text-neutral-300">
                        {t("compose.saveRecoveryHint")}
                      </p>
                      <div class="flex flex-wrap gap-x-4 gap-y-1">
                        <button
                          type="button"
                          onClick={() => recovery().save()}
                          class="inline-flex min-h-11 md:min-h-0 items-center text-sm text-accent hover:underline"
                        >
                          {t("compose.saveRecoveryDraft")}
                        </button>
                        <button
                          type="button"
                          onClick={() => recovery().reload()}
                          class="inline-flex min-h-11 md:min-h-0 items-center text-sm text-accent hover:underline"
                        >
                          {t("compose.reloadDraft")}
                        </button>
                        <button
                          type="button"
                          onClick={() => recovery().keepAndClose()}
                          class="inline-flex min-h-11 md:min-h-0 items-center text-sm text-accent hover:underline"
                        >
                          {t("compose.keepDraftAndClose")}
                        </button>
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            </Show>
            {/* Native disabled descendants cover even an already-open emoji panel.
              The toolbar below has its own fieldset with the same rule. */}
            <fieldset disabled={!props.canEditDraft} class="contents">
              {/* Modal Content */}
              <div class="p-4">
                <Show when={props.submitError}>
                  <p role="alert" class="mb-3 text-sm text-red-400">
                    {props.submitError}
                  </p>
                </Show>
                {/* The post goes to your reach. This control only NARROWS who can
                see it (public / unlisted / followers); a post is not filed into
                a community — that's a separate, deliberate action. */}
                <div class="mb-3 flex flex-wrap items-center gap-2">
                  <label class="sr-only" for="post-visibility">
                    {t("posts.visibility")}
                  </label>
                  <select
                    id="post-visibility"
                    value={props.postVisibility}
                    onChange={(e) =>
                      props.onPostVisibilityChange(
                        e.currentTarget.value as PostVisibility,
                      )
                    }
                    class="min-h-11 md:min-h-0 bg-neutral-800 text-white text-sm rounded-full px-3 py-2 md:py-1.5 outline-none border border-neutral-700 focus:border-accent transition-colors"
                  >
                    <For each={VISIBILITY_OPTIONS}>
                      {(opt) => (
                        <option value={opt.value}>{t(opt.labelKey)}</option>
                      )}
                    </For>
                  </select>
                </div>

                {/* Read-only reach line reflecting the chosen visibility. */}
                <p class="mb-3 px-1 text-xs text-neutral-500">{reach()}</p>

                {/* Content warning input */}
                <Show when={showCw()}>
                  <div class="mb-3">
                    <input
                      ref={cwInputRef}
                      type="text"
                      value={props.postSummary}
                      onInput={(e) =>
                        props.onPostSummaryChange(e.currentTarget.value)
                      }
                      placeholder={t("posts.cwPlaceholder")}
                      aria-label={t("posts.cwPlaceholder")}
                      class={`w-full bg-neutral-800 text-white placeholder-neutral-500 rounded-lg px-3 py-2 text-sm outline-none border transition-colors ${
                        summaryOverLimit()
                          ? "border-red-500 focus:ring-1 focus:ring-red-500"
                          : "border-neutral-700 focus:border-accent"
                      }`}
                    />
                    <div class="mt-1 flex items-center justify-end gap-2 px-1">
                      <Show when={summaryOverLimit()}>
                        <span class="break-keep wrap-anywhere text-xs text-red-500">
                          {t("compose.cwTooLong")}
                        </span>
                      </Show>
                      <span
                        class={`shrink-0 whitespace-nowrap text-xs tabular-nums ${
                          summaryOverLimit()
                            ? "text-red-500"
                            : "text-neutral-500"
                        }`}
                      >
                        {t("posts.charCount")
                          .replace("{count}", String(summaryLength()))
                          .replace("{max}", String(MAX_SUMMARY_LENGTH))}
                      </span>
                    </div>
                  </div>
                </Show>

                <div class="flex gap-3">
                  <UserAvatar
                    avatarUrl={props.actor.icon_url}
                    name={props.actor.name || props.actor.username}
                    size={48}
                  />
                  <div class="flex-1">
                    <textarea
                      ref={textareaRef}
                      value={props.postContent}
                      onInput={(e) =>
                        props.onPostContentChange(e.currentTarget.value)
                      }
                      onKeyDown={(e) => {
                        if (
                          (e.metaKey || e.ctrlKey) &&
                          e.key === "Enter" &&
                          !isComposingKey(e)
                        ) {
                          e.preventDefault();
                          if (!canSubmit()) return;
                          void props.onSubmit().then((canClose) => {
                            if (canClose) props.onSubmitSuccess();
                          });
                        }
                      }}
                      placeholder={props.placeholder}
                      aria-label={props.placeholder}
                      class="w-full bg-transparent text-white placeholder-neutral-500 resize-none outline-none text-lg min-h-[120px]"
                      autofocus
                    />
                    <Show when={props.uploadedMedia.length > 0}>
                      <div class="flex flex-col gap-3 mt-2">
                        {/* Index (not For): the alt-text inputs are editable and
                        onMediaAltChange rebuilds the array with a NEW object per
                        edited row — <For> keys by reference, so it would recreate
                        the <input> on every keystroke and drop focus. */}
                        <Index each={props.uploadedMedia}>
                          {(media, idx) => (
                            <div class="flex gap-3 md:gap-2 items-start">
                              <div class="relative shrink-0">
                                {/* Staged videos preview as a muted first-frame
                                <video>; images keep the <img> path. */}
                                <Show
                                  when={media().content_type.startsWith(
                                    "video/",
                                  )}
                                  fallback={
                                    <img
                                      src={media().preview}
                                      alt={media().name || ""}
                                      class="w-20 h-20 object-cover rounded-lg"
                                    />
                                  }
                                >
                                  <video
                                    src={media().preview}
                                    muted
                                    playsinline
                                    preload="metadata"
                                    aria-label={
                                      media().name || t("compose.videoPreview")
                                    }
                                    class="w-20 h-20 object-cover rounded-lg bg-black"
                                  />
                                </Show>
                                <button
                                  type="button"
                                  onClick={() => props.onRemoveMedia(idx)}
                                  aria-label={t("compose.removeMedia")}
                                  class="absolute -top-2.5 -right-2.5 flex min-h-11 min-w-11 items-center justify-center rounded-full md:-top-1 md:-right-1 md:min-h-0 md:min-w-0 md:p-0.5 md:bg-black/70 md:hover:bg-neutral-800"
                                >
                                  <span class="flex items-center justify-center rounded-full bg-black/80 p-1 hover:bg-neutral-800 md:bg-transparent md:p-0">
                                    <CloseIcon />
                                  </span>
                                </button>
                              </div>
                              <div class="flex-1">
                                <label class="sr-only" for={`media-alt-${idx}`}>
                                  {t("posts.altLabel")}
                                </label>
                                <input
                                  id={`media-alt-${idx}`}
                                  type="text"
                                  value={media().name || ""}
                                  onInput={(e) =>
                                    props.onMediaAltChange(
                                      idx,
                                      e.currentTarget.value,
                                    )
                                  }
                                  placeholder={t("posts.altPlaceholder")}
                                  class="w-full bg-neutral-800 text-white placeholder-neutral-500 rounded-lg px-3 py-2 text-sm outline-none border border-neutral-700 focus:border-accent transition-colors"
                                />
                                <Show
                                  when={
                                    media().expires_at &&
                                    !requiresReupload(media())
                                  }
                                >
                                  <p class="mt-1 text-xs text-neutral-400">
                                    {t("compose.mediaDeadline").replace(
                                      "{date}",
                                      new Date(
                                        media().expires_at!,
                                      ).toLocaleString(),
                                    )}
                                  </p>
                                </Show>
                                <Show when={requiresReupload(media())}>
                                  <p
                                    role="status"
                                    class="mt-1 text-xs text-amber-300"
                                  >
                                    {media().sourceFile
                                      ? t("compose.mediaRenewRequired")
                                      : t("compose.mediaReselect")}
                                  </p>
                                  <Show when={media().sourceFile}>
                                    <button
                                      type="button"
                                      disabled={props.uploading}
                                      onClick={() => props.onReuploadMedia(idx)}
                                      class="mt-1 inline-flex min-h-11 md:min-h-0 items-center text-sm text-accent hover:underline disabled:opacity-50"
                                    >
                                      {t("compose.mediaReupload")}
                                    </button>
                                  </Show>
                                </Show>
                              </div>
                            </div>
                          )}
                        </Index>
                      </div>
                      {/* Under the attachments, not in the toolbar, where it
                        wrapped to four lines and grew the pinned row. */}
                      <p class="mt-2 text-xs text-neutral-500">
                        {t("compose.mediaMemoryOnly")}
                      </p>
                    </Show>
                  </div>
                </div>

                {/* Emoji picker */}
                <Show when={showEmoji()}>
                  <div
                    ref={emojiPanelRef}
                    class="mt-3 rounded-xl border border-neutral-800 bg-neutral-900 p-2"
                  >
                    <EmojiPicker onSelect={insertEmoji} />
                  </div>
                </Show>
              </div>
            </fieldset>
          </div>

          <fieldset disabled={!props.canEditDraft} class="contents">
            {/* Modal Footer */}
            <div class="flex shrink-0 items-center gap-2 px-4 py-3 border-t border-neutral-800">
              {/* The server accepts JPEG/PNG/GIF/WebP images and MP4/WebM
                videos; `accept` is advisory, so uploadMediaAtom re-validates
                type and per-kind size with specific error messages. */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                onInput={props.onFileSelect}
                class="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef?.click()}
                disabled={props.uploading || props.uploadedMedia.length >= 4}
                aria-label={t("compose.addMedia")}
                class="flex min-h-11 min-w-11 items-center justify-center p-2 md:min-h-0 md:min-w-0 text-accent hover:bg-[var(--accent)]/10 rounded-full disabled:opacity-50 transition-colors"
              >
                <ImageIcon />
              </button>
              <button
                type="button"
                ref={emojiToggleRef}
                onClick={() => setShowEmoji((v) => !v)}
                aria-label={t("posts.addEmoji")}
                aria-pressed={showEmoji()}
                class={`flex min-h-11 min-w-11 items-center justify-center p-2 md:min-h-0 md:min-w-0 rounded-full transition-colors disabled:opacity-50 ${
                  showEmoji()
                    ? "text-accent bg-accent-soft"
                    : "text-accent hover:bg-[var(--accent)]/10"
                }`}
              >
                <span class="text-lg leading-none">{"\u{1F642}"}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCw((v) => !v)}
                aria-label={t("posts.cwToggle")}
                aria-pressed={showCw()}
                class={`flex min-h-11 min-w-11 items-center justify-center px-2.5 py-2 md:min-h-0 md:min-w-0 md:px-2 md:py-1 rounded-full text-sm font-bold transition-colors disabled:opacity-50 ${
                  showCw()
                    ? "text-accent bg-accent-soft"
                    : "text-accent hover:bg-[var(--accent)]/10"
                }`}
              >
                CW
              </button>
              <Show when={props.uploading}>
                <span class="text-sm text-neutral-500">
                  {t("common.uploading")}
                </span>
              </Show>
              <Show when={props.uploadError}>
                <span role="alert" class="text-sm text-red-500">
                  {props.uploadError}
                </span>
              </Show>
              <span class="ml-auto hidden sm:inline text-xs text-neutral-500">
                {t("compose.submitHint").replace(
                  "{shortcut}",
                  submitShortcutLabel(),
                )}
              </span>
            </div>
          </fieldset>
        </div>
      </div>
      {/* Discard confirm — layered above the composer; cancel keeps editing. */}
      <ConfirmSheet
        open={showDiscard()}
        title={t("posts.discardTitle")}
        body={t("posts.discardBody")}
        confirmLabel={t("posts.discardConfirm")}
        cancelLabel={t("posts.keepEditing")}
        destructive
        onConfirm={confirmDiscard}
        onCancel={() => setShowDiscard(false)}
      />
    </Show>
  );
}
