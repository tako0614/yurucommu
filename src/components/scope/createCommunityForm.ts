import { createSignal } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { useSetAtom } from "solid-jotai";
import type { Translate } from "../../i18n/state.ts";
import { createCommunity } from "../../lib/api.ts";
import { refreshScopesAtom } from "../../atoms/scope.ts";
import { pushToast, toastsAtom } from "../../atoms/toast.ts";

// The client checks the community handle before submitting. The server validates
// the request and returns any validation failure through the create response.
const NAME_PATTERN = /^[a-zA-Z0-9_]+$/;
// Kept in sync with RESERVED_NAMES in src/backend/routes/communities/routes.ts.
const RESERVED_NAMES = new Set([
  "admin",
  "administrator",
  "system",
  "root",
  "moderator",
  "mod",
  "community",
  "communities",
  "group",
  "groups",
  "user",
  "users",
  "api",
  "ap",
  "activitypub",
  "webfinger",
  "well_known",
  "settings",
  "config",
  "configuration",
  "help",
  "support",
  "about",
  "terms",
  "privacy",
  "legal",
  "dmca",
  "copyright",
  "login",
  "logout",
  "register",
  "signup",
  "signin",
  "auth",
  "null",
  "undefined",
  "true",
  "false",
  "test",
  "demo",
]);
const isNameValid = (name: string) => {
  const trimmed = name.trim();
  return (
    trimmed.length >= 2 &&
    trimmed.length <= 32 &&
    NAME_PATTERN.test(trimmed) &&
    !trimmed.startsWith("_") &&
    !trimmed.endsWith("_") &&
    !/^\d+$/.test(trimmed) &&
    !RESERVED_NAMES.has(trimmed.toLowerCase())
  );
};

interface CommunityFormOptions {
  t: Translate;
  onClose: () => void;
}

export function createCommunityForm({ t, onClose }: CommunityFormOptions) {
  const navigate = useNavigate();
  const setToasts = useSetAtom(toastsAtom);
  const refreshScopes = useSetAtom(refreshScopesAtom);

  const [name, setName] = createSignal("");
  const [displayName, setDisplayName] = createSignal("");
  const [summary, setSummary] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);

  const reset = () => {
    setName("");
    setDisplayName("");
    setSummary("");
  };

  const close = () => {
    if (submitting()) return;
    reset();
    onClose();
  };

  const canSubmit = () => isNameValid(name()) && !submitting();
  const nameInvalid = () => name().trim().length > 0 && !isNameValid(name());

  // Inline reserved-name feedback so the owner sees it before submit rather than
  // as a raw backend toast.
  const isReserved = () => {
    const trimmed = name().trim().toLowerCase();
    return trimmed.length > 0 && RESERVED_NAMES.has(trimmed);
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (!canSubmit()) return;
    setSubmitting(true);
    try {
      const community = await createCommunity({
        name: name().trim(),
        display_name: displayName().trim() || undefined,
        summary: summary().trim() || undefined,
      });
      // Surface the new community as a selectable filter pill, then take the
      // owner to the community's OWN surface (/groups/:name) — not by hijacking
      // the global home filter, which would silently narrow their unified home.
      await refreshScopes();
      pushToast(
        setToasts,
        t("scope.created").replace(
          "{name}",
          community.display_name || community.name,
        ),
        { kind: "success" },
      );
      reset();
      onClose();
      navigate(`/groups/${encodeURIComponent(community.name)}`);
    } catch (err) {
      console.error("Failed to create community:", err);
      // Strip a leading HTTP status prefix (e.g. "400: ...") so the toast shows
      // the human-readable backend reason, not the raw status line.
      const raw = err instanceof Error && err.message ? err.message : "";
      const message =
        raw.replace(/^\s*\d{3}:\s*/, "").trim() || t("scope.createFailed");
      pushToast(setToasts, message, { kind: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  return {
    name,
    setName,
    displayName,
    setDisplayName,
    summary,
    setSummary,
    submitting,
    nameInvalid,
    isReserved,
    canSubmit,
    close,
    handleSubmit,
  };
}
