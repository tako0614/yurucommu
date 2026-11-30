import { createEffect, createSignal, untrack, type Accessor } from "solid-js";
import { useAtom, useAtomValue, type useStore } from "solid-jotai";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "../atoms/auth.ts";
import {
  pendingRepliesAtom,
  replyDraftScopeAtom,
  replyDraftStateAtom,
  stopReplyDraftTrackingIfIdle,
  trackReplyDraftScope,
  replyDraftBinding,
  sameReplyDraftBinding,
  readReplyDraft,
  saveReplyDraft,
  clearAcknowledgedReplyDraft,
  type ReplyDraftBinding,
} from "../atoms/reply-draft.ts";
import { pushToast, type ToastWriter } from "../atoms/toast.ts";
import { ApiError, createPost } from "../lib/api.ts";
import { captureConnectionEndpoints } from "../lib/connection-endpoints.ts";
import type { Language, Translate } from "../lib/i18n.tsx";
import { acknowledgesPost } from "../lib/post-acknowledgement.ts";
import { decodeApIdParam } from "../lib/routeApId.ts";
import { classifyWriteFailure } from "../lib/write-outcome.ts";
import type { Post } from "../types/index.ts";

type PostDetailStore = ReturnType<typeof useStore>;

type ReplyProjection = {
  isVisible: (sameScope: () => boolean) => boolean;
  acknowledgeFeed: () => void;
  appendReply: (reply: Post) => void;
};

type PostDetailReplyOptions = {
  store: PostDetailStore;
  routePostId: Accessor<string | undefined>;
  post: Accessor<Post | null>;
  replyTarget: Accessor<{ requested: string; canonical: string } | null>;
  captureProjection: (target: Post) => ReplyProjection;
  error: Accessor<string | null>;
  setError: (value: string | null) => void;
  language: Accessor<Language>;
  t: Translate;
  setToasts: ToastWriter;
};

// The Provider outlives the route. Validate each acknowledgement against
// the session and endpoint that were current when its request began.
export function capturePostDetailWriteScope(
  store: PostDetailStore,
  actorApId: string,
  path: string,
  draftScope?: symbol,
): () => boolean {
  const epoch = store.get(authSessionEpochAtom);
  const instanceId = store.get(selectedInstanceIdAtom);
  const hostedUserId = store.get(hostedUserAtom)?.id ?? null;
  const sameConnection = captureConnectionEndpoints(() => [path]);
  return () => {
    try {
      return (
        !store.get(logoutBusyAtom) &&
        store.get(actorAtom)?.ap_id === actorApId &&
        store.get(authSessionEpochAtom) === epoch &&
        (draftScope === undefined ||
          store.get(replyDraftScopeAtom) === draftScope) &&
        store.get(selectedInstanceIdAtom) === instanceId &&
        (store.get(hostedUserAtom)?.id ?? null) === hostedUserId &&
        sameConnection()
      );
    } catch {
      return false;
    }
  };
}

// Mirrors the backend MAX_POST_CONTENT_LENGTH (posts/transformers.ts). The
// server stays the authority (it rejects an over-length reply with 400); this
// only powers the counter + a local submit gate so the user sees the limit
// before the round-trip instead of an opaque error.
const MAX_REPLY_LENGTH = 5000;
export function usePostDetailReply({
  store,
  routePostId,
  post,
  replyTarget,
  captureProjection,
  error,
  setError,
  language,
  t,
  setToasts,
}: PostDetailReplyOptions) {
  const [replyContent, setReplyContent] = createSignal("");
  const [replyDraftNotRetained, setReplyDraftNotRetained] = createSignal(false);
  const replyDraftScope = useAtomValue(replyDraftScopeAtom);
  const savedReplyDrafts = useAtomValue(replyDraftStateAtom);
  let localOnlyReplyDraft: { id: string; scope: symbol } | null = null;
  let displayedReplyId = "";
  let displayedReplyBinding: ReplyDraftBinding | null = null;
  let replyBindingError: string | null = null;
  // A pending send belongs to its target, even after navigating away and back.
  const [pendingReplies, setPendingReplies] = useAtom(pendingRepliesAtom);
  const replying = () => {
    const id = post()?.ap_id;
    return id ? pendingReplies().has(id) : false;
  };
  let replyDraftRevision = 0;

  // The Provider outlives this route. Keep each in-memory draft associated
  // with its original target without refetching when the user types.
  createEffect(() => {
    const requested = decodeApIdParam(routePostId());
    const target = replyTarget();
    const scope = replyDraftScope();
    // solid-jotai reconciles object values in place, so observe the changed
    // Map property rather than only the containing proxy.
    savedReplyDrafts()?.entries;
    if (!target || target.requested !== requested) return;
    const id = target.canonical;
    if (localOnlyReplyDraft?.id === id && localOnlyReplyDraft.scope === scope)
      return;
    const binding = replyDraftBinding(store);
    if (
      displayedReplyId === id &&
      displayedReplyBinding?.scope === scope &&
      !sameReplyDraftBinding(displayedReplyBinding, binding) &&
      untrack(replyContent)
    ) {
      localOnlyReplyDraft = { id, scope };
      setReplyDraftNotRetained(true);
      return;
    }
    localOnlyReplyDraft = null;
    displayedReplyId = id;
    displayedReplyBinding = binding;
    setReplyDraftNotRetained(false);
    setReplyContent(readReplyDraft(store, id)?.text ?? "");
  });

  const updateReplyContent = (readValue: () => string) => {
    const id = post()?.ap_id;
    const target = replyTarget();
    if (
      !id ||
      !target ||
      target.requested !== decodeApIdParam(routePostId()) ||
      target.canonical !== id
    )
      return;
    replyDraftRevision++;
    const value = readValue();
    const binding = replyDraftBinding(store);
    localOnlyReplyDraft = {
      id,
      scope: store.get(replyDraftScopeAtom),
    };
    if (value && !sameReplyDraftBinding(displayedReplyBinding, binding)) {
      setReplyDraftNotRetained(true);
      setReplyContent(value);
      return;
    }
    if (!value) {
      displayedReplyBinding = binding;
      if (replyBindingError && untrack(error) === replyBindingError)
        setError(null);
      replyBindingError = null;
    }
    const retained = saveReplyDraft(store, id, value);
    if (retained) localOnlyReplyDraft = null;
    setReplyDraftNotRetained(!retained);
    setReplyContent(value);
  };

  const replyOverLimit = () => replyContent().length > MAX_REPLY_LENGTH;

  const handleReply = async () => {
    const target = post();
    const content = replyContent().trim();
    const actorApId = store.get(actorAtom)?.ap_id;
    if (
      !content ||
      !target ||
      !actorApId ||
      replyOverLimit() ||
      store.get(pendingRepliesAtom).has(target.ap_id) ||
      store.get(logoutBusyAtom)
    )
      return;
    if (
      !sameReplyDraftBinding(displayedReplyBinding, replyDraftBinding(store))
    ) {
      setReplyDraftNotRetained(true);
      replyBindingError =
        language() === "ja"
          ? "接続が変わったため、この下書きは送信できません。必要ならコピーし、内容を消してから書き直してください。"
          : "The connection changed. Copy this draft if needed, then clear it before writing again.";
      setError(replyBindingError);
      return;
    }
    const projection = captureProjection(target);
    const draftRevision = replyDraftRevision;
    const draftScope = store.get(replyDraftScopeAtom);
    const submittedDraft = readReplyDraft(store, target.ap_id);
    let sameScope: () => boolean;
    try {
      sameScope = capturePostDetailWriteScope(
        store,
        actorApId,
        "/api/posts",
        draftScope,
      );
    } catch (e) {
      console.error("Failed to prepare reply:", e);
      setError(t("feedback.postFailed"));
      return;
    }
    const samePage = () => projection.isVisible(sameScope);
    const attempt = Symbol();
    setPendingReplies((pending) => new Map(pending).set(target.ap_id, attempt));
    trackReplyDraftScope(store);
    setError(null);
    try {
      const newReply = await createPost({
        content,
        in_reply_to: target.ap_id,
      });
      if (!sameScope()) return;
      if (!acknowledgesPost(newReply, actorApId, content)) {
        throw new Error(
          "Post response did not acknowledge the submitted reply",
        );
      }
      const clearedDraft = clearAcknowledgedReplyDraft(
        store,
        target.ap_id,
        submittedDraft,
      );
      projection.acknowledgeFeed();
      if (!samePage()) {
        pushToast(setToasts, t("feedback.postCreated"), { kind: "success" });
        return;
      }
      projection.appendReply(newReply);
      if (
        clearedDraft ||
        (!submittedDraft && replyDraftRevision === draftRevision)
      ) {
        localOnlyReplyDraft = null;
        setReplyDraftNotRetained(false);
        setReplyContent("");
      } else {
        pushToast(setToasts, t("feedback.postDraftKept"), {
          kind: "info",
          timeout: 0,
        });
      }
    } catch (e) {
      if (!sameScope()) return;
      console.error("Failed to reply:", e);
      const failure = classifyWriteFailure(e);
      const message =
        failure === "unconfirmed"
          ? t("feedback.postUnconfirmed")
          : e instanceof ApiError && /too long/i.test(e.message)
            ? t("posts.tooLong").replace("{max}", String(MAX_REPLY_LENGTH))
            : t("feedback.postFailed");
      if (samePage()) {
        setError(message);
      } else {
        pushToast(setToasts, message, {
          kind: "error",
          ...(failure === "unconfirmed" ? { timeout: 0 } : {}),
        });
      }
    } finally {
      setPendingReplies((pending) => {
        if (pending.get(target.ap_id) !== attempt) return pending;
        const next = new Map(pending);
        next.delete(target.ap_id);
        return next;
      });
      stopReplyDraftTrackingIfIdle(store);
    }
  };

  const canSubmitReply = () =>
    Boolean(replyContent().trim()) && !replying() && !replyOverLimit();

  return {
    replyContent,
    replyDraftNotRetained,
    replyOverLimit,
    replyLimit: MAX_REPLY_LENGTH,
    canSubmitReply,
    updateReplyContent,
    handleReply,
  };
}
