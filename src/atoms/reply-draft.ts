import { atom, createStore } from "jotai/vanilla";
import {
  actorAtom,
  authSessionEpochAtom,
  hostedUserAtom,
  logoutBusyAtom,
  selectedInstanceIdAtom,
} from "./auth.ts";
import { getYurucommuApiTransport } from "../lib/api.ts";
import { getAuthStrategy } from "../lib/plugin.ts";

// Provider-scoped so leaving and reopening a post cannot duplicate an in-flight send.
export const pendingRepliesAtom = atom<ReadonlyMap<string, symbol>>(new Map());

type ReplyDraft = { text: string; revision: object };
export type ReplyDraftBinding = {
  scope: symbol;
  strategy: ReturnType<typeof getAuthStrategy>;
  transport: ReturnType<typeof getYurucommuApiTransport>;
  postUrl: string;
};
type ReplyDraftState = ReplyDraftBinding & {
  entries: ReadonlyMap<string, ReplyDraft>;
};
type ReplyDraftStore = ReturnType<typeof createStore>;

// A new Actor object for the same ID is an ordinary auth refresh. Subscribing
// to these scalar identities while drafts or sends exist also observes an
// A → B → A switch while the detail page itself is unmounted.
const replyActorIdAtom = atom((get) => get(actorAtom)?.ap_id ?? null);
const replyHostedUserIdAtom = atom((get) => get(hostedUserAtom)?.id ?? null);
export const replyDraftScopeAtom = atom((get) => {
  get(replyActorIdAtom);
  get(replyHostedUserIdAtom);
  get(authSessionEpochAtom);
  get(selectedInstanceIdAtom);
  return Symbol();
});
export const replyDraftStateAtom = atom<ReplyDraftState | null>(null);
const replyDraftSubscriptions = new WeakMap<ReplyDraftStore, () => void>();
const MAX_REPLY_DRAFTS = 32;
const MAX_REPLY_DRAFT_CHARACTERS = 250_000;

export function stopReplyDraftTrackingIfIdle(store: ReplyDraftStore) {
  if (
    store.get(replyDraftStateAtom)?.entries.size ||
    store.get(pendingRepliesAtom).size
  )
    return;
  const stop = replyDraftSubscriptions.get(store);
  replyDraftSubscriptions.delete(store);
  stop?.();
}

export function trackReplyDraftScope(store: ReplyDraftStore) {
  if (replyDraftSubscriptions.has(store)) return;
  const stop = store.sub(replyDraftScopeAtom, () => {
    const saved = store.get(replyDraftStateAtom);
    if (saved && saved.scope !== store.get(replyDraftScopeAtom)) {
      store.set(replyDraftStateAtom, null);
    }
    stopReplyDraftTrackingIfIdle(store);
  });
  replyDraftSubscriptions.set(store, stop);
}

export function replyDraftBinding(
  store: ReplyDraftStore,
): ReplyDraftBinding | null {
  try {
    if (!store.get(replyActorIdAtom) || store.get(logoutBusyAtom)) return null;
    const strategy = getAuthStrategy();
    const transport = getYurucommuApiTransport();
    return {
      scope: store.get(replyDraftScopeAtom),
      strategy,
      transport,
      postUrl: transport.resolveUrl("/api/posts"),
    };
  } catch {
    return null;
  }
}

export function sameReplyDraftBinding(
  state: ReplyDraftBinding | null,
  binding: ReplyDraftBinding | null,
) {
  return (
    state !== null &&
    binding !== null &&
    state.scope === binding.scope &&
    state.strategy === binding.strategy &&
    state.transport === binding.transport &&
    state.postUrl === binding.postUrl
  );
}

function currentReplyDraftState(store: ReplyDraftStore) {
  const saved = store.get(replyDraftStateAtom);
  if (!saved || sameReplyDraftBinding(saved, replyDraftBinding(store)))
    return saved;
  store.set(replyDraftStateAtom, null);
  stopReplyDraftTrackingIfIdle(store);
  return null;
}

export function readReplyDraft(store: ReplyDraftStore, id: string) {
  return currentReplyDraftState(store)?.entries.get(id);
}

// False means the current textarea remains usable, but cannot be retained
// across navigation; the caller must make that limitation visible.
export function saveReplyDraft(
  store: ReplyDraftStore,
  id: string,
  text: string,
) {
  trackReplyDraftScope(store);
  const binding = replyDraftBinding(store);
  if (!binding) {
    store.set(replyDraftStateAtom, null);
    stopReplyDraftTrackingIfIdle(store);
    return false;
  }
  const prior = currentReplyDraftState(store);
  const entries = new Map(prior?.entries ?? []);
  entries.delete(id);
  const total = [...entries.values()].reduce(
    (sum, entry) => sum + entry.text.length,
    text.length,
  );
  const retained =
    !text ||
    (entries.size < MAX_REPLY_DRAFTS && total <= MAX_REPLY_DRAFT_CHARACTERS);
  if (text && retained) entries.set(id, { text, revision: {} });
  if (entries.size) trackReplyDraftScope(store);
  store.set(replyDraftStateAtom, entries.size ? { ...binding, entries } : null);
  stopReplyDraftTrackingIfIdle(store);
  return retained;
}

export function clearAcknowledgedReplyDraft(
  store: ReplyDraftStore,
  id: string,
  expected: ReplyDraft | undefined,
) {
  const current = currentReplyDraftState(store);
  if (!expected || current?.entries.get(id) !== expected) return false;
  const entries = new Map(current.entries);
  entries.delete(id);
  store.set(replyDraftStateAtom, entries.size ? { ...current, entries } : null);
  stopReplyDraftTrackingIfIdle(store);
  return true;
}
