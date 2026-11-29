import { createSignal } from "solid-js";
import type { Actor } from "../../types/index.ts";

export interface ProfileEditSubmission {
  name: string;
  summary: string;
  icon_url: string | undefined;
  header_url: string | undefined;
  is_private: boolean;
  fields: { name: string; value: string }[];
}

// Mastodon-parity cap on structured profile fields.
export const MAX_PROFILE_FIELDS = 4;

// A fresh editor instance owns one draft. The route only receives a snapshot
// when Save is pressed; later edits or a different actor cannot alter it.
export function createProfileEditDraft(profile: Actor) {
  const [editName, setEditName] = createSignal(profile.name || "");
  const [editSummary, setEditSummary] = createSignal(profile.summary || "");
  const [editIsPrivate, setEditIsPrivate] = createSignal(
    profile.is_private || false,
  );
  const [editIconUrl, setEditIconUrl] = createSignal<string | undefined>(
    profile.icon_url || undefined,
  );
  const [editHeaderUrl, setEditHeaderUrl] = createSignal<string | undefined>(
    profile.header_url || undefined,
  );
  const [editFields, setEditFields] = createSignal(
    (profile.fields ?? []).map((field) => ({ ...field })),
  );

  const submitted = (): ProfileEditSubmission => {
    // PUT /me replaces the stored fields; omit incomplete rows and keep the
    // same cap as the editor and backend.
    const cleanFields = editFields()
      .map((field) => ({
        name: field.name.trim(),
        value: field.value.trim(),
      }))
      .filter((field) => field.name && field.value)
      .slice(0, MAX_PROFILE_FIELDS);
    return {
      name: editName().trim(),
      summary: editSummary().trim(),
      icon_url: editIconUrl() || undefined,
      header_url: editHeaderUrl() || undefined,
      is_private: editIsPrivate(),
      fields: cleanFields,
    };
  };

  return {
    editName,
    setEditName,
    editSummary,
    setEditSummary,
    editIsPrivate,
    setEditIsPrivate,
    editIconUrl,
    setEditIconUrl,
    editHeaderUrl,
    setEditHeaderUrl,
    editFields,
    setEditFields,
    submitted,
  };
}
