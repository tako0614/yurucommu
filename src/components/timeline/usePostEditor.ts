import { createSignal } from "solid-js";
import { pushToast, type ToastWriter } from "../../atoms/toast.ts";
import { editPost } from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";
import type { Post } from "../../types/index.ts";

type PostEdit = Pick<Post, "content" | "summary">;

export function usePostEditor(
  t: Translate,
  setToasts: ToastWriter,
  applyEdit: (target: Post, updated: PostEdit) => void,
) {
  const [editingPost, setEditingPost] = createSignal<Post | null>(null);
  const [savingEdit, setSavingEdit] = createSignal(false);

  const handleSaveEdit = async (data: PostEdit) => {
    const target = editingPost();
    if (!target || savingEdit()) return;
    setSavingEdit(true);
    try {
      const updated = await editPost(target.ap_id, data);
      applyEdit(target, updated);
      setEditingPost(null);
      pushToast(setToasts, t("feedback.postEdited"), { kind: "success" });
    } catch (e) {
      console.error("Failed to edit post:", e);
      pushToast(setToasts, t("feedback.editFailed"), { kind: "error" });
    } finally {
      setSavingEdit(false);
    }
  };

  return { editingPost, setEditingPost, savingEdit, handleSaveEdit };
}
