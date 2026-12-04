import {
  atom,
  type Atom,
  type Getter,
  type Setter,
  type WritableAtom,
} from "jotai/vanilla";
import { tAtom } from "../i18n/state.ts";
import {
  allowedMimeTypes,
  getYurucommuApiTransport,
  maxImageFileSize,
  maxVideoFileSize,
} from "../lib/api.ts";
import { uploadProductMedia } from "../lib/media-upload.ts";
import { getAuthStrategy } from "../lib/plugin.ts";
import {
  mediaNeedsReupload,
  type MediaUploadScope,
  type UploadedMedia,
} from "../lib/staged-media.ts";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "./auth.ts";

export function captureMediaScope(get: Getter): MediaUploadScope | null {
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

export function ownsMediaScope(get: Getter, scope: MediaUploadScope): boolean {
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

interface PostComposerMediaAtoms {
  postingAtom: Atom<boolean>;
  postDraftRecoveryNeededAtom: Atom<boolean>;
  canEditPostDraftAtom: Atom<boolean>;
  postSubmitErrorAtom: WritableAtom<string | null, [string | null], void>;
}

export function createPostComposerMedia({
  postingAtom,
  postDraftRecoveryNeededAtom,
  canEditPostDraftAtom,
  postSubmitErrorAtom,
}: PostComposerMediaAtoms) {
  const uploadedMediaAtom = atom<UploadedMedia[]>([]);
  // Sign-out/instance changes discard local File handles and previews from the
  // previous scope. An outstanding upload checks the same fence before adoption.
  const discardForeignMediaAtom = atom(null, (get, set) => {
    const items = get(uploadedMediaAtom);
    const foreign = items.filter(
      (item) => item.uploadScope && !ownsMediaScope(get, item.uploadScope),
    );
    if (!foreign.length) return;
    foreign.forEach(
      (item) => item.preview && URL.revokeObjectURL(item.preview),
    );
    set(
      uploadedMediaAtom,
      items.filter((item) => !foreign.includes(item)),
    );
  });
  const uploadingAtom = atom(false);
  // A selection may upload several files sequentially. Keep the whole batch busy,
  // including the intervals in which the per-file uploading flag is false.
  const uploadSelectionsPendingAtom = atom(0);
  const uploadErrorAtom = atom<string | null>(null);

  const uploadMedia = async (get: Getter, set: Setter, file: File) => {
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
  };

  const reuploadMedia = async (get: Getter, set: Setter, index: number) => {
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
  };

  const removeMedia = (get: Getter, set: Setter, index: number) => {
    if (!get(canEditPostDraftAtom)) return;
    set(uploadedMediaAtom, (prev) => {
      const media = prev[index];
      if (media?.preview) URL.revokeObjectURL(media.preview);
      return prev.filter((_, i) => i !== index);
    });
  };

  // Update the alt text (`name`) of an uploaded attachment. Client-only.
  const setMediaAlt = (
    get: Getter,
    set: Setter,
    payload: { index: number; alt: string },
  ) => {
    if (!get(canEditPostDraftAtom)) return;
    set(uploadedMediaAtom, (prev) =>
      prev.map((m, i) =>
        i === payload.index ? { ...m, name: payload.alt } : m,
      ),
    );
  };

  const releaseSubmitted = (set: Setter, submitted: UploadedMedia[]) => {
    submitted.forEach(
      (item) => item.preview && URL.revokeObjectURL(item.preview),
    );
    set(uploadedMediaAtom, []);
  };

  const markSubmittedExpired = (set: Setter, submitted: UploadedMedia[]) => {
    set(uploadedMediaAtom, (current) =>
      current.map((item) =>
        submitted.some((candidate) =>
          candidate.uploadId
            ? candidate.uploadId === item.uploadId &&
              candidate.r2_key === item.r2_key
            : candidate === item,
        )
          ? { ...item, needsReupload: true }
          : item,
      ),
    );
  };

  const discardStaged = (set: Setter) => {
    set(uploadedMediaAtom, (prev) => {
      prev.forEach((m) => m.preview && URL.revokeObjectURL(m.preview));
      return [];
    });
  };

  return {
    uploadedMediaAtom,
    discardForeignMediaAtom,
    uploadingAtom,
    uploadSelectionsPendingAtom,
    uploadErrorAtom,
    uploadMedia,
    reuploadMedia,
    removeMedia,
    setMediaAlt,
    releaseSubmitted,
    markSubmittedExpired,
    discardStaged,
  };
}
