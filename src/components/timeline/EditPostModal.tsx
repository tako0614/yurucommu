import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Post } from "../../types/index.ts";
import { CloseIconLarge } from "./TimelineIcons.tsx";
import { ConfirmSheet } from "../ConfirmSheet.tsx";
import { isComposingKey } from "../../lib/ime.ts";
import { submitShortcutLabel } from "../../lib/shortcuts.ts";
import { useDialog } from "../../lib/useDialog.ts";
import { useI18n } from "../../lib/i18n.tsx";

// Mirrors the backend limits (posts/transformers.ts). The server stays the
// authority; these only power the counter + a local submit gate.
const MAX_CONTENT_LENGTH = 5000;
const MAX_SUMMARY_LENGTH = 500;

interface EditPostModalProps {
  // The post being edited. The modal is mounted fresh per open (keyed <Show> in
  // the parent), so initialising local signals from these props is safe.
  post: Post;
  saving: boolean;
  onClose: () => void;
  onSave: (data: { content: string; summary: string | null }) => void;
}

// Edit modal for your own post's text + content warning. Only the fields the
// PATCH endpoint accepts (content, summary) are editable here — visibility,
// media and community binding are fixed once a post is published, matching the
// federated Update(Note) the backend emits.
export function EditPostModal(props: EditPostModalProps) {
  const { t } = useI18n();
  let dialogRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  let cwInputRef: HTMLInputElement | undefined;

  const origContent = props.post.content;
  const origSummary = props.post.summary ?? "";

  const [content, setContent] = createSignal(origContent);
  const [summary, setSummary] = createSignal(origSummary);
  // The CW row starts open when the post already carries a content warning so
  // an existing CW is visible (and removable) on open.
  const [showCw, setShowCw] = createSignal(origSummary.trim().length > 0);

  // The effective CW: empty when the row is collapsed, so toggling CW off and
  // saving clears the warning (the backend reads `summary: ""` as null).
  const effectiveSummary = () => (showCw() ? summary().trim() : "");

  const contentLength = () => content().trim().length;
  const summaryLength = () => summary().trim().length;
  const contentOverLimit = () => contentLength() > MAX_CONTENT_LENGTH;
  const summaryOverLimit = () =>
    showCw() && summaryLength() > MAX_SUMMARY_LENGTH;
  const overLimit = () => contentOverLimit() || summaryOverLimit();

  // Only enable save when something actually changed — an unchanged save would
  // still fan out a no-op Update(Note) to followers.
  const isDirty = () =>
    content().trim() !== origContent.trim() ||
    effectiveSummary() !== origSummary.trim();

  const canSave = createMemo(
    () => contentLength() > 0 && !overLimit() && isDirty() && !props.saving,
  );

  // Discard-confirm gate: a dirty edit closed via Escape / backdrop / the
  // header close button is minutes of rewriting — never drop it on a stray
  // tap (mirrors TimelinePostModal's gate).
  const [showDiscard, setShowDiscard] = createSignal(false);

  const requestClose = () => {
    if (props.saving) return;
    if (isDirty()) {
      setShowDiscard(true);
      return;
    }
    props.onClose();
  };

  const confirmDiscard = () => {
    setShowDiscard(false);
    props.onClose();
  };

  // Stays registered while 「下書きを破棄しますか？」 is up: the dialog stack
  // gives that sheet Escape and Tab first. Unregistering ran this dialog's
  // focus restore under the sheet, so 編集を続ける handed focus to the opener
  // behind the still-open editor instead of back into it.
  useDialog({
    isOpen: () => true,
    onClose: requestClose,
    container: () => dialogRef,
    initialFocus: () => textareaRef,
  });

  createEffect(() => {
    if (showCw()) queueMicrotask(() => cwInputRef?.focus());
  });

  const handleSave = () => {
    if (!canSave()) return;
    // Always send `summary` as a string — the edit endpoint only treats a
    // string-typed summary as "provided", so an empty string is what CLEARS a
    // content warning. Sending `null` would be read as "unchanged" and leave a
    // removed CW (and its `sensitive` flag) stuck on the post.
    props.onSave({
      content: content().trim(),
      summary: effectiveSummary(),
    });
  };

  // Portal: inside <main> the phone's bottom nav and post button paint over
  // the sheet and take its taps.
  return (
    <Portal>
      <div
        class="fixed inset-0 bg-black/70 flex items-start justify-center z-50 p-4 pt-12 text-white"
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("editPost.title")}
          // Header (保存) and footer stay put; only the body scrolls, as in
          // the post composer. With the CW row open on a landscape phone the
          // dialog outgrew the screen and its CW toggle sat below the edge.
          class="bg-neutral-900 w-full max-w-lg max-h-[calc(100dvh-4rem)] flex flex-col overflow-hidden rounded-2xl border border-neutral-800"
        >
          {/* Header */}
          {/* At 320px the title ran into the counter: the counter and 保存
              keep their width and stay on one line, the title gives way. */}
          <div class="flex shrink-0 items-center justify-between gap-2 px-4 py-3 border-b border-neutral-800">
            <div class="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={requestClose}
                aria-label={t("common.close")}
                class="-ml-2 flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 md:min-h-0 md:min-w-0 text-white transition-colors hover:bg-neutral-800 hover:text-neutral-300"
              >
                <CloseIconLarge />
              </button>
              <h2 class="min-w-0 truncate text-base font-bold">
                {t("editPost.title")}
              </h2>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <span
                class={`whitespace-nowrap text-xs tabular-nums ${
                  contentOverLimit() ? "text-red-500" : "text-neutral-500"
                }`}
              >
                {t("posts.charCount")
                  .replace("{count}", String(contentLength()))
                  .replace("{max}", String(MAX_CONTENT_LENGTH))}
              </span>
              <button
                type="button"
                onClick={handleSave}
                disabled={!canSave()}
                class="min-h-11 md:min-h-0 whitespace-nowrap px-4 py-1.5 bg-accent disabled:bg-neutral-700 disabled:text-neutral-500 rounded-full font-bold text-sm transition-colors"
              >
                {props.saving ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>

          {/* Body */}
          <div class="min-h-0 overflow-y-auto scroll-py-2 p-4">
            {/* Content warning input */}
            <Show when={showCw()}>
              <div class="mb-3">
                <input
                  ref={cwInputRef}
                  type="text"
                  value={summary()}
                  onInput={(e) => setSummary(e.currentTarget.value)}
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
                      summaryOverLimit() ? "text-red-500" : "text-neutral-500"
                    }`}
                  >
                    {t("posts.charCount")
                      .replace("{count}", String(summaryLength()))
                      .replace("{max}", String(MAX_SUMMARY_LENGTH))}
                  </span>
                </div>
              </div>
            </Show>

            <textarea
              ref={textareaRef}
              value={content()}
              onInput={(e) => setContent(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (
                  (e.metaKey || e.ctrlKey) &&
                  e.key === "Enter" &&
                  !isComposingKey(e)
                ) {
                  e.preventDefault();
                  handleSave();
                }
              }}
              placeholder={t("posts.placeholder")}
              aria-label={t("posts.placeholder")}
              class="w-full bg-transparent text-white placeholder-neutral-500 resize-none outline-none text-lg min-h-[120px]"
            />
          </div>

          {/* Footer — CW toggle only (media/visibility are fixed on edit). */}
          <div class="flex shrink-0 items-center gap-2 px-4 py-3 border-t border-neutral-800">
            <button
              type="button"
              onClick={() => setShowCw((v) => !v)}
              aria-label={t("posts.cwToggle")}
              aria-pressed={showCw()}
              class={`flex min-h-11 min-w-11 items-center justify-center px-2.5 py-2 md:min-h-0 md:min-w-0 md:px-2 md:py-1 rounded-full text-sm font-bold transition-colors ${
                showCw()
                  ? "text-accent bg-accent-soft"
                  : "text-accent hover:bg-[var(--accent)]/10"
              }`}
            >
              CW
            </button>
            <span class="ml-auto hidden sm:inline text-xs text-neutral-500">
              {t("compose.saveHint").replace(
                "{shortcut}",
                submitShortcutLabel(),
              )}
            </span>
          </div>
        </div>
        {/* Discard confirm — layered above the editor; cancel keeps editing. */}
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
      </div>
    </Portal>
  );
}
