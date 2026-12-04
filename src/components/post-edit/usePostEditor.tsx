import { createSignal, Show } from "solid-js";
import { useSetAtom, useStore } from "solid-jotai";
import {
  actorAtom,
  authSessionEpochAtom,
  logoutBusyAtom,
} from "../../atoms/auth.ts";
import { acknowledgeFeedEditAtom } from "../../atoms/feed-cache.ts";
import { observedIdentityMarkerAtom } from "../../atoms/identity-scoped-state.ts";
import { pushToast, type ToastWriter } from "../../atoms/toast.ts";
import { apiPatch, assertOk } from "../../lib/api.ts";
import { captureConnectionEndpoints } from "../../lib/connection-endpoints.ts";
import type { Translate } from "../../lib/i18n.tsx";
import {
  projectPostEditAcknowledgement,
  type PostEdit,
  type PostEditResponse,
  type PostEditResult,
} from "../../lib/post-edit-projection.ts";
import type { Post } from "../../types/index.ts";
import { EditPostModal } from "./EditPostModal.tsx";

export function usePostEditor(
  t: Translate,
  setToasts: ToastWriter,
  applyEdit?: (target: Post, updated: PostEditResult) => void,
) {
  const store = useStore();
  const acknowledgeFeedEdit = useSetAtom(acknowledgeFeedEditAtom);
  const [editingPost, setEditingPost] = createSignal<Post | null>(null);
  const [savingEdit, setSavingEdit] = createSignal(false);

  const handleSaveEdit = async (data: PostEdit) => {
    const target = editingPost();
    if (
      !target ||
      savingEdit() ||
      store.get(logoutBusyAtom) ||
      store.get(actorAtom)?.ap_id !== target.author.ap_id
    )
      return;
    const path = `/api/posts/${encodeURIComponent(target.ap_id)}`;
    const identity = store.get(observedIdentityMarkerAtom);
    const epoch = store.get(authSessionEpochAtom);
    const sameEndpoint = captureConnectionEndpoints(() => [path]);
    const sameSession = () =>
      !store.get(logoutBusyAtom) &&
      store.get(observedIdentityMarkerAtom) === identity &&
      store.get(authSessionEpochAtom) === epoch &&
      sameEndpoint();
    setSavingEdit(true);
    try {
      const response = await apiPatch(path, data);
      await assertOk(response, "Failed to edit post");
      const { post } = (await response.json()) as PostEditResponse;
      if (!sameSession()) return;
      const updated = projectPostEditAcknowledgement(post);
      acknowledgeFeedEdit(target.ap_id, updated);
      applyEdit?.(target, updated);
      setEditingPost(null);
      pushToast(setToasts, t("feedback.postEdited"), { kind: "success" });
    } catch (e) {
      if (!sameSession()) return;
      console.error("Failed to edit post:", e);
      pushToast(setToasts, t("feedback.editFailed"), { kind: "error" });
    } finally {
      setSavingEdit(false);
    }
  };

  const openEdit = (post: Post) => setEditingPost(post);
  const EditDialog = () => (
    <Show when={editingPost()} keyed>
      {(target) => (
        <EditPostModal
          post={target}
          saving={savingEdit()}
          onClose={() => setEditingPost(null)}
          onSave={handleSaveEdit}
        />
      )}
    </Show>
  );

  return { openEdit, EditDialog };
}
