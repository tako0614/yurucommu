import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { useAtom, useAtomValue, useSetAtom } from "solid-jotai";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
} from "../../atoms/auth.ts";
import { tAtom } from "../../i18n/state.ts";
import { showPostModalAtom } from "../../atoms/shell.ts";
import {
  canEditPostDraftAtom,
  closePostModalAtom,
  closeSubmittedPostModalAtom,
  recoverPostDraftAtom,
  saveRecoveryPostDraftAtom,
  hideRetainedPostModalAtom,
  exportLegacyPostDraftAtom,
  postDraftRecoveryStatusAtom,
  createPostAtom,
  discardForeignMediaAtom,
  postContentAtom,
  postSummaryAtom,
  postSubmitErrorAtom,
  postVisibilityAtom,
  postingAtom,
  removeMediaAtom,
  reuploadMediaAtom,
  setMediaAltAtom,
  uploadedMediaAtom,
  uploadErrorAtom,
  uploadingAtom,
  uploadSelectionsPendingAtom,
  uploadMediaAtom,
} from "../../atoms/post-composer.ts";
import {
  TimelinePostModal,
  type DraftRecoveryControls,
} from "../timeline/TimelinePostModal.tsx";

// App-shell-level post composer. Opened by `showPostModalAtom` so the IG-like
// center "Create" affordance works from any route. A confirmed post updates
// the cached feeds through the composer's acknowledgment write.
//
// A post belongs to the INDIVIDUAL, not to a community: it always goes to your
// reach with the chosen public/unlisted/followers visibility. It is decoupled
// from the home view filter (`inhabitedScopeAtom`) — narrowing your VIEW to a
// community never silently re-aims where a post lands. (Deliberately scoping a
// post to one group is a separate, future affordance.)
export function GlobalPostComposer() {
  const t = useAtomValue(tAtom);
  const actor = useAtomValue(actorAtom);
  const [showModal] = useAtom(showPostModalAtom);

  const [postContent, setPostContent] = useAtom(postContentAtom);
  const [postSummary, setPostSummary] = useAtom(postSummaryAtom);
  const [postVisibility, setPostVisibility] = useAtom(postVisibilityAtom);
  const posting = useAtomValue(postingAtom);
  const recoveryStatus = useAtomValue(postDraftRecoveryStatusAtom);
  const canEditDraft = useAtomValue(canEditPostDraftAtom);
  const exportLegacyDraft = useSetAtom(exportLegacyPostDraftAtom);
  const [legacyExportFailed, setLegacyExportFailed] = createSignal(false);
  const uploadedMedia = useAtomValue(uploadedMediaAtom);
  const uploading = useAtomValue(uploadingAtom);
  const [pendingSelections, setPendingSelections] = useAtom(
    uploadSelectionsPendingAtom,
  );
  const uploadsPending = () => uploading() || pendingSelections() > 0;
  const uploadError = useAtomValue(uploadErrorAtom);
  const submitError = useAtomValue(postSubmitErrorAtom);

  const doCreatePost = useSetAtom(createPostAtom);
  const doUploadMedia = useSetAtom(uploadMediaAtom);
  const doRemoveMedia = useSetAtom(removeMediaAtom);
  const doReuploadMedia = useSetAtom(reuploadMediaAtom);
  const doSetMediaAlt = useSetAtom(setMediaAltAtom);
  const doClosePostModal = useSetAtom(closePostModalAtom);
  const doCloseSubmittedPostModal = useSetAtom(closeSubmittedPostModalAtom);
  const doRecoverPostDraft = useSetAtom(recoverPostDraftAtom);
  const doSaveRecoveryDraft = useSetAtom(saveRecoveryPostDraftAtom);
  const doHideRetainedPostModal = useSetAtom(hideRetainedPostModalAtom);
  const doDiscardForeignMedia = useSetAtom(discardForeignMediaAtom);
  const authEpoch = useAtomValue(authSessionEpochAtom);
  const hostedUser = useAtomValue(hostedUserAtom);
  const instanceId = useAtomValue(selectedInstanceIdAtom);
  createEffect(() => {
    actor();
    authEpoch();
    hostedUser();
    instanceId();
    doDiscardForeignMedia();
    setLegacyExportFailed(false);
  });

  const handleExportLegacyDraft = () => {
    setLegacyExportFailed(false);
    try {
      const backup = exportLegacyDraft();
      if (!backup) throw new Error("No readable unassigned draft");
      const url = URL.createObjectURL(
        new Blob([backup], { type: "application/json" }),
      );
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "yurucommu-unassigned-draft.json";
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setLegacyExportFailed(true);
    }
  };

  const draftRecovery = createMemo<DraftRecoveryControls>(() => {
    const { required, notice, legacyAvailable } = recoveryStatus();
    const legacyDraft = legacyAvailable
      ? {
          exportDraft: handleExportLegacyDraft,
          error: legacyExportFailed()
            ? t()("compose.legacyDraftExportFailed")
            : null,
        }
      : null;
    if (!required) return { kind: "ready", notice, legacyDraft };
    return {
      kind: "required",
      notice,
      legacyDraft,
      save: doSaveRecoveryDraft,
      reload: doRecoverPostDraft,
      keepAndClose: doHideRetainedPostModal,
    };
  });

  const handleFileSelect = async (
    e: InputEvent & { currentTarget: HTMLInputElement },
  ) => {
    const input = e.currentTarget;
    if (posting() || uploadsPending() || recoveryStatus().required) {
      input.value = "";
      return;
    }
    const files = input.files;
    if (!files || files.length === 0) return;
    setPendingSelections((count) => count + 1);
    try {
      for (const file of Array.from(files)) {
        await doUploadMedia(file);
      }
    } finally {
      input.value = "";
      setPendingSelections((count) => count - 1);
    }
  };

  const handlePost = (): Promise<void> => {
    // The post is yours, addressed to your reach with the chosen visibility —
    // never bound to a community by default.
    // Keep the settlement turn before closing so queued draft updates land first.
    return doCreatePost({
      content: postContent(),
      summary: postSummary(),
      visibility: postVisibility(),
      community_ap_id: undefined,
    })
      .then(Boolean)
      .then((canClose) => {
        if (canClose) doCloseSubmittedPostModal();
      });
  };

  const handleClose = () => {
    doClosePostModal();
  };

  return (
    <Show when={actor()}>
      {(currentActor) => (
        <TimelinePostModal
          isOpen={showModal()}
          actor={currentActor()}
          postContent={postContent()}
          onPostContentChange={(value) => {
            if (canEditDraft()) setPostContent(value);
          }}
          postSummary={postSummary()}
          onPostSummaryChange={(value) => {
            if (canEditDraft()) setPostSummary(value);
          }}
          postVisibility={postVisibility()}
          onPostVisibilityChange={(value) => {
            if (canEditDraft()) setPostVisibility(value);
          }}
          placeholder={t()("posts.placeholder")}
          submitLabel={t()("posts.post")}
          submittingLabel={t()("posts.posting")}
          onClose={handleClose}
          canEditDraft={canEditDraft()}
          draftRecovery={draftRecovery()}
          onSubmit={handlePost}
          posting={posting()}
          onFileSelect={handleFileSelect}
          uploadedMedia={uploadedMedia()}
          onRemoveMedia={doRemoveMedia}
          onReuploadMedia={doReuploadMedia}
          onMediaAltChange={(index, alt) => doSetMediaAlt({ index, alt })}
          uploading={uploadsPending()}
          uploadError={uploadError()}
          submitError={submitError()}
        />
      )}
    </Show>
  );
}
