import { atom, type Getter, type PrimitiveAtom } from "jotai/vanilla";
import {
  createScopedPostDraftAtoms,
  type PostDraft,
  type PostVisibility,
} from "./post-draft.ts";
import { createPostOutcomeAtoms } from "./post-outcome.ts";
import { tAtom } from "../i18n/state.ts";
import {
  allowedMimeTypes,
  createPost,
  maxImageFileSize,
  maxVideoFileSize,
  getYurucommuApiTransport,
  ApiError,
} from "../lib/api.ts";
import { uploadProductMedia } from "../lib/media-upload.ts";
import {
  mediaNeedsReupload,
  type MediaUploadScope,
  type UploadedMedia,
} from "../lib/staged-media.ts";
import { getAuthStrategy } from "../lib/plugin.ts";
import { classifyWriteFailure } from "../lib/write-outcome.ts";
import { acknowledgesPost } from "../lib/post-acknowledgement.ts";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  selectedInstanceIdAtom,
  logoutBusyAtom,
} from "./auth.ts";
import { pushToast, toastWriter } from "./toast.ts";
import { showPostModalAtom } from "./shell.ts";
import { acknowledgeCreatedPostAtom } from "./feed-cache.ts";
import { observedIdentityMarkerAtom } from "./identity-scoped-state.ts";

// Mirrors the backend MAX_POST_CONTENT_LENGTH (posts/transformers.ts), used to
// surface a specific message when the server rejects an over-length post.
const MAX_POST_CONTENT_LENGTH = 5000;
export type CreatePostOptions = {
  content: string;
  summary?: string;
  visibility?: PostVisibility;
  // When set, the post is bound to this community (audience = its members). It
  // comes from the inhabited scope, not a visibility control: default post
  // visibility stays public. Community-scoped posts only surface in that
  // community's reach, so a created one is not prepended to the personal head.
  community_ap_id?: string;
};

// --- Post composition ---
//
// The composer draft (body + content warning + chosen audience) is persisted to
// localStorage so an unsent post survives a reload or a navigation away and is
// restored the next time the composer opens — the composer atoms are mounted
// once at shell level (GlobalPostComposer), so on app load they re-sync from
// storage. A successful post clears only its unchanged submitted draft; an
// explicit discard clears the current draft. Visibility is
// persisted alongside the text so restoring a draft can never silently widen a
// followers-only post back to public. Staged media is NOT part of the draft
// (blob URLs / File handles are not serializable); text is.
const postDraft = createScopedPostDraftAtoms((get) => {
  const scope = captureMediaScope(get);
  if (!scope) return null;
  try {
    const url = new URL(scope.postUrl, globalThis.location?.href);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return {
      origin: url.origin,
      actorApId: scope.actorApId,
      instanceId: scope.instanceId,
      hostedUserId: scope.hostedUserId,
    };
  } catch {
    return null;
  }
});
export const postContentAtom = postDraft.contentAtom;
export const postSummaryAtom = postDraft.summaryAtom;
export const postVisibilityAtom = postDraft.visibilityAtom;
export const postDraftWriteFailedAtom = postDraft.writeFailedAtom;
export const legacyPostDraftAvailableAtom = postDraft.legacyAvailableAtom;
export const exportLegacyPostDraftAtom = postDraft.exportLegacyAtom;
const compositionMarkerAtom = atom((get) => {
  get(observedIdentityMarkerAtom);
  get(authSessionEpochAtom);
  get(postDraft.namespaceAtom);
  return {};
});
type CompositionState = {
  pending: object | null;
  error: string | null;
  notice: string | null;
  recoveryRequested: boolean;
  acknowledged: PostDraft | null;
};
const initialComposition: CompositionState = {
  pending: null,
  error: null,
  notice: null,
  recoveryRequested: false,
  acknowledged: null,
};
// Cache atom configurations, not draft values. A's pending attempt/recovery
// must survive A→B→A without appearing in B or being reset by an old finally.
const compositionConfigurations = new Map<
  string,
  {
    state: PrimitiveAtom<CompositionState>;
    outcome: ReturnType<typeof createPostOutcomeAtoms>;
  }
>();
function currentCompositionConfiguration(get: Getter) {
  const namespace = get(postDraft.namespaceAtom);
  if (!namespace) return null;
  let state = compositionConfigurations.get(namespace);
  if (!state) {
    state = {
      state: atom({ ...initialComposition }),
      outcome: createPostOutcomeAtoms(namespace),
    };
    compositionConfigurations.set(namespace, state);
  }
  return state;
}
function currentComposition(get: Getter) {
  return currentCompositionConfiguration(get)?.state ?? null;
}
function compositionField<K extends keyof CompositionState>(key: K) {
  return atom(
    (get) => {
      const state = currentComposition(get);
      return state ? get(state)[key] : initialComposition[key];
    },
    (get, set, value: CompositionState[K]) => {
      const state = currentComposition(get);
      if (state) set(state, (previous) => ({ ...previous, [key]: value }));
    },
  );
}
const pendingPostAtom = compositionField("pending");
export const postingAtom = atom(
  (get) => get(pendingPostAtom) !== null,
  (_get, set, value: boolean) => set(pendingPostAtom, value ? {} : null),
);
const postSubmitMemoryErrorAtom = compositionField("error");
const postDraftMemoryNoticeAtom = compositionField("notice");
export const postSubmitErrorAtom = atom(
  (get) => {
    const error = get(postSubmitMemoryErrorAtom);
    if (error || get(pendingPostAtom)) return error;
    const journal = currentCompositionConfiguration(get)?.outcome;
    if (!journal) return null;
    const outcome = get(journal.valueAtom);
    const unconfirmed = get(tAtom)("feedback.postUnconfirmed");
    if (outcome.kind === "unreadable")
      return get(tAtom)("compose.draftSaveFailed");
    if (outcome.kind === "invalid") return unconfirmed;
    const notice = get(postDraftMemoryNoticeAtom);
    if (notice)
      return outcome.kind === "record" &&
        outcome.caution === "pending" &&
        notice !== unconfirmed
        ? unconfirmed
        : null;
    return outcome.kind === "record" && outcome.caution === "pending"
      ? unconfirmed
      : null;
  },
  (_get, set, value: string | null) => set(postSubmitMemoryErrorAtom, value),
);
export const postDraftNoticeAtom = atom(
  (get) => {
    const notice = get(postDraftMemoryNoticeAtom);
    if (get(pendingPostAtom)) return notice;
    const journal = currentCompositionConfiguration(get)?.outcome;
    const outcome = journal ? get(journal.valueAtom) : null;
    const error = get(postSubmitMemoryErrorAtom);
    const fault =
      outcome?.kind === "unreadable"
        ? get(tAtom)("compose.draftSaveFailed")
        : outcome?.kind === "invalid"
          ? get(tAtom)("feedback.postUnconfirmed")
          : null;
    if (fault) {
      if (error && error !== fault)
        return notice && notice !== fault ? `${notice}\n${fault}` : fault;
      return notice === fault ? null : notice;
    }
    if (notice) return notice;
    if (outcome?.kind !== "record") return null;
    if (outcome.caution === "confirmed")
      return get(tAtom)("feedback.postDraftKept");
    const unconfirmed = get(tAtom)("feedback.postUnconfirmed");
    // A newer request's definite rejection does not settle the earlier post.
    return error && error !== unconfirmed ? unconfirmed : null;
  },
  (_get, set, value: string | null) => set(postDraftMemoryNoticeAtom, value),
);
const postDraftRecoveryRequestedAtom = compositionField("recoveryRequested");
export const postDraftRecoveryNeededAtom = atom(
  (get) => get(postDraftRecoveryRequestedAtom) || get(postDraftWriteFailedAtom),
  (_get, set, needed: boolean) => set(postDraftRecoveryRequestedAtom, needed),
);
export const canEditPostDraftAtom = atom(
  (get) => !get(postingAtom) && !get(postDraftRecoveryNeededAtom),
);
export const postDraftRecoveryStatusAtom = atom((get) => ({
  required: get(postDraftRecoveryNeededAtom),
  notice:
    get(postDraftNoticeAtom) ??
    (get(postDraftWriteFailedAtom)
      ? get(tAtom)("compose.draftSaveFailed")
      : null),
  legacyAvailable: get(legacyPostDraftAvailableAtom),
}));
const acknowledgedDraftAtom = compositionField("acknowledged");
export const recoverPostDraftAtom = atom(null, (get, set) => {
  const stored = postDraft.read(get);
  const acknowledged = get(acknowledgedDraftAtom);
  const matches = (draft: PostDraft | null) =>
    draft !== null &&
    draft.content === get(postContentAtom) &&
    draft.summary === get(postSummaryAtom) &&
    draft.visibility === get(postVisibilityAtom);
  if (
    matches(stored) ||
    (matches(acknowledged) && !get(postDraftWriteFailedAtom))
  ) {
    if (set(postDraft.refreshAtom)) set(postDraftRecoveryNeededAtom, false);
  }
});
export const saveRecoveryPostDraftAtom = atom(null, (_get, set) => {
  if (set(postDraft.saveAtom)) set(postDraftRecoveryNeededAtom, false);
});
export const uploadedMediaAtom = atom<UploadedMedia[]>([]);
function captureMediaScope(get: Getter): MediaUploadScope | null {
  const actorApId = get(actorAtom)?.ap_id;
  if (!actorApId || get(logoutBusyAtom)) return null;
  const transport = getYurucommuApiTransport();
  return {
    actorApId,
    authEpoch: get(authSessionEpochAtom),
    instanceId: get(selectedInstanceIdAtom),
    hostedUserId: get(hostedUserAtom)?.id ?? null,
    strategy: getAuthStrategy(),
    transport,
    uploadUrl: transport.resolveUrl("/api/media/upload"),
    postUrl: transport.resolveUrl("/api/posts"),
  };
}

function ownsMediaScope(get: Getter, scope: MediaUploadScope): boolean {
  const transport = getYurucommuApiTransport();
  return (
    !get(logoutBusyAtom) &&
    get(actorAtom)?.ap_id === scope.actorApId &&
    get(authSessionEpochAtom) === scope.authEpoch &&
    get(selectedInstanceIdAtom) === scope.instanceId &&
    (get(hostedUserAtom)?.id ?? null) === scope.hostedUserId &&
    getAuthStrategy() === scope.strategy &&
    transport === scope.transport &&
    transport.resolveUrl("/api/media/upload") === scope.uploadUrl &&
    transport.resolveUrl("/api/posts") === scope.postUrl
  );
}

// Sign-out/instance changes discard local File handles and previews from the
// previous scope. An outstanding upload checks the same fence before adoption.
export const discardForeignMediaAtom = atom(null, (get, set) => {
  const items = get(uploadedMediaAtom);
  const foreign = items.filter(
    (item) => item.uploadScope && !ownsMediaScope(get, item.uploadScope),
  );
  if (!foreign.length) return;
  foreign.forEach((item) => item.preview && URL.revokeObjectURL(item.preview));
  set(
    uploadedMediaAtom,
    items.filter((item) => !foreign.includes(item)),
  );
});
export const uploadingAtom = atom(false);
// A selection may upload several files sequentially. Keep the whole batch busy,
// including the intervals in which the per-file uploading flag is false.
export const uploadSelectionsPendingAtom = atom(0);
export const uploadErrorAtom = atom<string | null>(null);

export const createPostAtom = atom(
  null,
  async (get, set, options: CreatePostOptions) => {
    const { content } = options;
    const submittingActorApId = get(actorAtom)?.ap_id;
    const media = get(uploadedMediaAtom);
    const scope = captureMediaScope(get);
    const draft = postDraft.capture(get);
    const configuration = currentCompositionConfiguration(get);
    const composition = configuration?.state;
    const outcome = configuration?.outcome;
    const marker = get(compositionMarkerAtom);
    const current = () =>
      scope !== null &&
      ownsMediaScope(get, scope) &&
      marker === get(compositionMarkerAtom);
    if (!draft || !composition || !outcome || !current()) {
      set(postSubmitErrorAtom, get(tAtom)("compose.draftScopeChanged"));
      return false;
    }
    if (
      (!content.trim() && media.length === 0) ||
      get(postingAtom) ||
      get(uploadingAtom) ||
      get(postDraftRecoveryNeededAtom) ||
      get(uploadSelectionsPendingAtom) > 0
    ) {
      return false;
    }

    if (
      media.some(
        (item) => item.uploadScope && !ownsMediaScope(get, item.uploadScope),
      )
    ) {
      set(postSubmitErrorAtom, get(tAtom)("compose.mediaScopeChanged"));
      return false;
    }
    if (media.some((item) => mediaNeedsReupload(item))) {
      set(postSubmitErrorAtom, get(tAtom)("compose.mediaExpired"));
      return false;
    }

    const durableAttempt = set(outcome.beginAtom);
    if (!durableAttempt) {
      set(postSubmitErrorAtom, get(tAtom)("compose.draftSaveFailed"));
      return false;
    }

    const attempt = {};
    set(composition, (previous) => ({
      ...previous,
      pending: attempt,
      error: null,
      notice: null,
      acknowledged: null,
    }));
    const updateAttempt = (change: Partial<CompositionState>) => {
      const previous = get(composition);
      if (previous.pending === attempt)
        set(composition, { ...previous, ...change });
    };
    try {
      const summary = options.summary?.trim();
      const newPost = await createPost({
        content: content.trim(),
        summary: summary ? summary : undefined,
        // Default visibility stays public; only forward an explicit choice.
        visibility:
          options.visibility && options.visibility !== "public"
            ? options.visibility
            : undefined,
        // Bind the post to the inhabited community scope (audience = members).
        community_ap_id: options.community_ap_id,
        attachments:
          media.length > 0
            ? media.map((m) => ({
                url: m.url,
                r2_key: m.r2_key,
                content_type: m.content_type,
                name: m.name?.trim() ? m.name.trim() : undefined,
              }))
            : undefined,
      });
      const acknowledged = acknowledgesPost(
        newPost,
        submittingActorApId,
        content.trim(),
      );
      if (acknowledged)
        set(outcome.finishAtom, { id: durableAttempt, confirmed: true });
      if (!current()) {
        updateAttempt({
          recoveryRequested: true,
          acknowledged: acknowledged
            ? {
                content,
                summary: options.summary ?? "",
                visibility: options.visibility ?? "public",
              }
            : null,
          notice: get(tAtom)(
            acknowledged
              ? "feedback.postDraftKept"
              : "feedback.postUnconfirmed",
          ),
        });
        return false;
      }
      if (!acknowledged) {
        throw new Error("Post response did not acknowledge the submitted Note");
      }
      if (newPost) {
        set(acknowledgeCreatedPostAtom, {
          post: newPost,
          communityApId: options.community_ap_id,
          visibility: options.visibility ?? "public",
        });
        // A storage event may still be queued when this ACK arrives. Check the
        // actual saved values too, not just this tab's observed atoms. This is
        // a synchronous reread, not cross-tab atomic compare-and-swap.
        const stored = draft.read();
        const memoryMatchesSubmission =
          get(postContentAtom) === content &&
          get(postSummaryAtom) === (options.summary ?? "") &&
          get(postVisibilityAtom) === (options.visibility ?? "public");
        const storageMatchesSubmission =
          stored?.content === content &&
          stored?.summary === (options.summary ?? "") &&
          stored?.visibility === (options.visibility ?? "public");
        const mayClearSubmittedDraft =
          memoryMatchesSubmission &&
          storageMatchesSubmission &&
          get(uploadedMediaAtom) === media;
        const canClearSubmittedDraft =
          mayClearSubmittedDraft && set(draft.clearAtom);
        if (canClearSubmittedDraft) {
          set(outcome.finishAtom, { id: durableAttempt, confirmed: false });
          media.forEach((m) => m.preview && URL.revokeObjectURL(m.preview));
          set(uploadedMediaAtom, []);
        } else {
          updateAttempt({
            acknowledged: {
              content,
              summary: options.summary ?? "",
              visibility: options.visibility ?? "public",
            },
          });
          const memoryMatchesStorage =
            get(postContentAtom) === stored?.content &&
            get(postSummaryAtom) === stored?.summary &&
            get(postVisibilityAtom) === stored?.visibility;
          const refreshed =
            stored &&
            !get(postDraftWriteFailedAtom) &&
            (memoryMatchesSubmission || memoryMatchesStorage)
              ? set(draft.refreshAtom)
              : null;
          updateAttempt({ recoveryRequested: !refreshed });
          updateAttempt({ notice: get(tAtom)("feedback.postDraftKept") });
        }
        pushToast(toastWriter(set), get(tAtom)("feedback.postCreated"), {
          kind: "success",
        });
        return canClearSubmittedDraft;
      }
      // A missing acknowledgement cannot establish that the server did not
      // persist the post. Keep the draft and describe the outcome honestly.
      throw new Error("Post response did not acknowledge the created post");
    } catch (e) {
      if (classifyWriteFailure(e) === "rejected")
        set(outcome.finishAtom, { id: durableAttempt, confirmed: false });
      if (!current()) {
        if (classifyWriteFailure(e) === "unconfirmed")
          updateAttempt({
            recoveryRequested: true,
            notice: get(tAtom)("feedback.postUnconfirmed"),
          });
        return false;
      }
      console.error("Failed to create post:", e);
      // Map a server-side length rejection to a specific message so an
      // over-length post is explained rather than a generic failure. A summary
      // (content warning) overflow is mapped to its own message so it is never
      // mislabelled as a body-too-long error.
      const isLengthRejection =
        e instanceof ApiError &&
        e.status === 400 &&
        /too long/i.test(e.message);
      const isSummaryRejection =
        isLengthRejection && /summary|content warning/i.test(e.message);
      let message: string;
      if (
        e instanceof ApiError &&
        e.status === 409 &&
        e.code === "MEDIA_EXPIRED"
      ) {
        // The response identifies no key. All submitted references need an
        // explicit renewal/removal, never a guessed expired row or auto POST.
        set(uploadedMediaAtom, (current) =>
          current.map((item) =>
            media.some((submitted) =>
              submitted.uploadId
                ? submitted.uploadId === item.uploadId &&
                  submitted.r2_key === item.r2_key
                : submitted === item,
            )
              ? { ...item, needsReupload: true }
              : item,
          ),
        );
        message = get(tAtom)("compose.mediaExpired");
      } else if (classifyWriteFailure(e) === "unconfirmed") {
        message = get(tAtom)("feedback.postUnconfirmed");
      } else if (isSummaryRejection) {
        message = get(tAtom)("compose.cwTooLong");
      } else if (isLengthRejection) {
        message = get(tAtom)("posts.tooLong").replace(
          "{max}",
          String(MAX_POST_CONTENT_LENGTH),
        );
      } else {
        message = get(tAtom)("feedback.postFailed");
      }
      pushToast(toastWriter(set), message, {
        kind: "error",
      });
      updateAttempt({ error: message });
      return false;
    } finally {
      updateAttempt({ pending: null });
    }
  },
);

export const uploadMediaAtom = atom(null, async (get, set, file: File) => {
  if (
    get(postingAtom) ||
    get(uploadingAtom) ||
    get(postDraftRecoveryNeededAtom)
  )
    return;
  const scope = captureMediaScope(get);
  if (!scope) return;
  if (get(uploadedMediaAtom).length >= 4) {
    // Selecting more than 4 files at once lands here for the excess — surface
    // the limit instead of silently dropping them.
    set(uploadErrorAtom, get(tAtom)("posts.mediaLimit"));
    return;
  }
  // Mirror the server's accept list (JPEG/PNG/GIF/WebP + MP4/WebM) with a
  // specific message: the file input's `accept` is advisory only, and the
  // package-level validateFile rejection would otherwise surface as a generic
  // "upload failed".
  if (!(allowedMimeTypes as readonly string[]).includes(file.type)) {
    set(uploadErrorAtom, get(tAtom)("posts.unsupportedMediaType"));
    return;
  }
  // Server-mirrored size caps (video 40MB / image 20MB), surfaced as a
  // friendly per-kind message before the doomed round-trip.
  const isVideo = file.type.startsWith("video/");
  const maxSize = isVideo ? maxVideoFileSize : maxImageFileSize;
  if (file.size > maxSize) {
    set(
      uploadErrorAtom,
      get(tAtom)(
        isVideo ? "posts.videoTooLarge" : "story.imageTooLarge",
      ).replace("{size}", String(maxSize / 1024 / 1024)),
    );
    return;
  }

  set(uploadingAtom, true);
  set(uploadErrorAtom, null);
  const current = () => ownsMediaScope(get, scope);
  try {
    const result = await uploadProductMedia(file, current);
    if (!current()) return;
    if (get(uploadedMediaAtom).length >= 4) {
      set(uploadErrorAtom, get(tAtom)("posts.mediaLimit"));
      return;
    }
    const preview = URL.createObjectURL(file);
    set(uploadedMediaAtom, (prev) => [
      ...prev,
      {
        url: result.url,
        r2_key: result.r2_key,
        content_type: result.content_type,
        preview,
        uploadId: crypto.randomUUID(),
        sourceFile: file,
        expires_at: result.expires_at,
        uploadScope: scope,
      },
    ]);
  } catch (e) {
    console.error("Failed to upload:", e);
    if (current()) set(uploadErrorAtom, get(tAtom)("common.uploadFailed"));
  } finally {
    set(uploadingAtom, false);
  }
});

export const reuploadMediaAtom = atom(null, async (get, set, index: number) => {
  if (
    get(postingAtom) ||
    get(uploadingAtom) ||
    get(postDraftRecoveryNeededAtom) ||
    get(uploadSelectionsPendingAtom) > 0
  )
    return;
  const item = get(uploadedMediaAtom)[index];
  if (!item) return;
  const scope = item.uploadScope;
  if (!scope || !ownsMediaScope(get, scope)) {
    set(uploadErrorAtom, get(tAtom)("compose.mediaScopeChanged"));
    return;
  }
  if (!item.sourceFile || !item.uploadId) {
    set(uploadErrorAtom, get(tAtom)("compose.mediaReselect"));
    return;
  }
  // Identity+key, not index or object reference: removal/replacement must win,
  // while a newer alt-text edit to this upload survives the await.
  const sameUpload = (candidate: UploadedMedia) =>
    candidate.uploadId === item.uploadId &&
    candidate.r2_key === item.r2_key &&
    candidate.sourceFile === item.sourceFile &&
    candidate.uploadScope === scope;
  const current = () =>
    ownsMediaScope(get, scope) && get(uploadedMediaAtom).some(sameUpload);
  set(uploadingAtom, true);
  set(uploadErrorAtom, null);
  try {
    const result = await uploadProductMedia(item.sourceFile, current);
    if (!current()) return;
    set(uploadedMediaAtom, (items) =>
      items.map((candidate) =>
        sameUpload(candidate)
          ? {
              ...candidate,
              url: result.url,
              r2_key: result.r2_key,
              content_type: result.content_type,
              expires_at: result.expires_at,
              needsReupload: false,
            }
          : candidate,
      ),
    );
    if (
      !get(uploadedMediaAtom).some((media) => mediaNeedsReupload(media)) &&
      get(postSubmitErrorAtom) === get(tAtom)("compose.mediaExpired")
    ) {
      set(postSubmitErrorAtom, null);
    }
  } catch (error) {
    console.error("Failed to renew media:", error);
    if (current()) set(uploadErrorAtom, get(tAtom)("common.uploadFailed"));
  } finally {
    set(uploadingAtom, false);
  }
});

export const removeMediaAtom = atom(null, (get, set, index: number) => {
  if (!get(canEditPostDraftAtom)) return;
  set(uploadedMediaAtom, (prev) => {
    const media = prev[index];
    if (media?.preview) URL.revokeObjectURL(media.preview);
    return prev.filter((_, i) => i !== index);
  });
});

// Update the alt text (`name`) of an uploaded attachment. Client-only.
export const setMediaAltAtom = atom(
  null,
  (get, set, payload: { index: number; alt: string }) => {
    if (!get(canEditPostDraftAtom)) return;
    set(uploadedMediaAtom, (prev) =>
      prev.map((m, i) =>
        i === payload.index ? { ...m, name: payload.alt } : m,
      ),
    );
  },
);

export const closePostModalAtom = atom(null, (get, set) => {
  if (
    get(postingAtom) ||
    get(uploadingAtom) ||
    get(postDraftRecoveryNeededAtom) ||
    get(uploadSelectionsPendingAtom) > 0
  )
    return;
  if (!set(postDraft.clearAtom)) {
    set(postDraftRecoveryNeededAtom, true);
    set(postDraftNoticeAtom, get(tAtom)("compose.draftSaveFailed"));
    return;
  }
  const outcome = currentCompositionConfiguration(get)?.outcome;
  if (outcome && !set(outcome.discardAtom)) {
    set(postSubmitErrorAtom, get(tAtom)("compose.draftSaveFailed"));
    return;
  }
  set(showPostModalAtom, false);
  set(uploadedMediaAtom, (prev) => {
    prev.forEach((m) => m.preview && URL.revokeObjectURL(m.preview));
    return [];
  });
  set(uploadErrorAtom, null);
  set(postSubmitErrorAtom, null);
  set(postDraftNoticeAtom, null);
});

// The acknowledged draft was already cleared in createPostAtom. Closing its
// modal must not write the persistent fields a second time.
export const closeSubmittedPostModalAtom = atom(null, (_get, set) => {
  set(showPostModalAtom, false);
  set(uploadErrorAtom, null);
  set(postSubmitErrorAtom, null);
  set(postDraftNoticeAtom, null);
});

// Recovery exit retains draft/media/notice and its resend/discard guard.
export const hideRetainedPostModalAtom = atom(null, (_get, set) => {
  set(showPostModalAtom, false);
});
