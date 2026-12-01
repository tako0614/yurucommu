import { createSignal } from "solid-js";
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
import type { Post } from "../../types/index.ts";

type PostEdit = Pick<Post, "content" | "summary">;
type PostEditResult = Pick<Post, "content" | "summary" | "edited_at">;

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
      // The SDK's editPost projection drops updated_at from the PATCH reply.
      const response = await apiPatch(path, data);
      await assertOk(response, "Failed to edit post");
      const { post } = (await response.json()) as {
        post: PostEdit & { updated_at: string };
      };
      if (!sameSession()) return;
      const updated = {
        content: post.content,
        summary: post.summary,
        edited_at: post.updated_at,
      };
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

  return { editingPost, setEditingPost, savingEdit, handleSaveEdit };
}
