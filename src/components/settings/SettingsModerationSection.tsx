import { createSignal, For, onMount, Show } from "solid-js";
import { SettingsSectionHeader } from "./SettingsSectionHeader.tsx";
import { isComposingKey } from "../../lib/ime.ts";
import {
  blockActor,
  blockDomain,
  type BlockedActor,
  type BlockedDomain,
  fetchBlockedActors,
  fetchBlockedDomains,
  fetchReports,
  type ModerationReport,
  resolveReport,
  unblockActor,
  unblockDomain,
} from "../../lib/api.ts";
import { ApiError } from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface SettingsModerationSectionProps {
  onBack: () => void;
  t: Translate;
}

export function SettingsModerationSection(
  props: SettingsModerationSectionProps,
) {
  const [domains, setDomains] = createSignal<BlockedDomain[]>([]);
  const [actors, setActors] = createSignal<BlockedActor[]>([]);
  const [reports, setReports] = createSignal<ModerationReport[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [forbidden, setForbidden] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  // Per-item in-flight guard. Without it the unblock/resolve buttons stay live
  // during their request and a double-tap fires duplicate DELETE/resolve calls.
  // Keys are namespaced so a domain/apId/report-id can't collide.
  const [pending, setPending] = createSignal<Set<string>>(new Set());
  const isPending = (key: string) => pending().has(key);
  const withPending = async (key: string, fn: () => Promise<void>) => {
    if (isPending(key)) return;
    setPending((prev) => new Set(prev).add(key));
    try {
      await fn();
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, a, r] = await Promise.all([
        fetchBlockedDomains(),
        fetchBlockedActors(),
        fetchReports(),
      ]);
      setDomains(d);
      setActors(a);
      setReports(r);
    } catch (e) {
      // The backend returns 403 for non-owners; surface the owner-only notice
      // rather than a generic failure so the gate is explained.
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true);
      } else {
        console.error("Failed to load moderation data:", e);
        setError(props.t("common.error"));
      }
    } finally {
      setLoading(false);
    }
  };

  onMount(loadAll);

  const addBlockedTarget =
    <Item,>(
      block: (target: string) => Promise<unknown>,
      read: () => Promise<Item[]>,
      update: (items: Item[]) => void,
      errorMessage: string,
    ) =>
    async (target: string, clearInput: () => void) => {
      setBusy(true);
      try {
        await block(target);
        clearInput();
        update(await read());
      } catch (e) {
        console.error(errorMessage, e);
        setError(props.t("common.error"));
      } finally {
        setBusy(false);
      }
    };

  const handleAddDomain = addBlockedTarget(
    blockDomain,
    fetchBlockedDomains,
    setDomains,
    "Failed to block domain:",
  );
  const handleAddActor = addBlockedTarget(
    blockActor,
    fetchBlockedActors,
    setActors,
    "Failed to block actor:",
  );

  const handleUnblockDomain = (domain: string) =>
    withPending(`domain:${domain}`, async () => {
      try {
        await unblockDomain(domain);
        setDomains((prev) => prev.filter((d) => d.domain !== domain));
      } catch (e) {
        console.error("Failed to unblock domain:", e);
        setError(props.t("common.error"));
      }
    });

  const handleUnblockActor = (apId: string) =>
    withPending(`actor:${apId}`, async () => {
      try {
        await unblockActor(apId);
        setActors((prev) => prev.filter((a) => a.actor_ap_id !== apId));
      } catch (e) {
        console.error("Failed to unblock actor:", e);
        setError(props.t("common.error"));
      }
    });

  const handleResolve = (id: string) =>
    withPending(`report:${id}`, async () => {
      try {
        await resolveReport(id);
        setReports((prev) =>
          prev.map((r) =>
            r.id === id ? { ...r, resolved_at: new Date().toISOString() } : r,
          ),
        );
      } catch (e) {
        console.error("Failed to resolve report:", e);
        setError(props.t("common.error"));
      }
    });

  return (
    <div class="flex flex-col h-full">
      <SettingsSectionHeader
        title={props.t("settings.moderation")}
        onBack={props.onBack}
      />
      <div class="flex-1 overflow-y-auto">
        <Show when={error()}>
          <div
            role="alert"
            class="mx-4 mt-4 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm"
          >
            {error()}
          </div>
        </Show>

        <Show when={forbidden()}>
          <div class="p-8 text-center text-neutral-500">
            {props.t("settings.moderationOwnerOnly")}
          </div>
        </Show>

        <Show when={loading() && !forbidden()}>
          <div class="p-8 text-center text-neutral-500">
            {props.t("common.loading")}
          </div>
        </Show>

        <Show when={!loading() && !forbidden()}>
          {/* Blocked domains */}
          <div class="border-b border-neutral-800 py-4">
            <div class="px-4 pb-3 text-sm text-neutral-500 uppercase">
              {props.t("settings.blockedDomains")}
            </div>
            <ModerationBlockForm
              label={props.t("settings.blockedDomains")}
              placeholder={props.t("settings.domainPlaceholder")}
              addLabel={props.t("settings.addBlockedDomain")}
              busy={busy()}
              onSubmit={handleAddDomain}
            />
            <For each={domains()}>
              {(d) => (
                <div class="flex items-center justify-between px-4 py-2">
                  <span class="truncate text-white">{d.domain}</span>
                  <button
                    type="button"
                    onClick={() => handleUnblockDomain(d.domain)}
                    disabled={isPending(`domain:${d.domain}`)}
                    class="min-h-11 md:min-h-0 text-sm text-accent hover:underline ml-3 shrink-0 disabled:opacity-50"
                  >
                    {props.t("settings.unblock")}
                  </button>
                </div>
              )}
            </For>
          </div>

          {/* Blocked actors */}
          <div class="border-b border-neutral-800 py-4">
            <div class="px-4 pb-3 text-sm text-neutral-500 uppercase">
              {props.t("settings.blockedActors")}
            </div>
            <ModerationBlockForm
              label={props.t("settings.blockedActors")}
              placeholder={props.t("settings.actorPlaceholder")}
              addLabel={props.t("settings.addBlockedActor")}
              busy={busy()}
              onSubmit={handleAddActor}
            />
            <For each={actors()}>
              {(a) => (
                <div class="flex items-center justify-between px-4 py-2">
                  <span class="truncate text-white">{a.actor_ap_id}</span>
                  <button
                    type="button"
                    onClick={() => handleUnblockActor(a.actor_ap_id)}
                    disabled={isPending(`actor:${a.actor_ap_id}`)}
                    class="min-h-11 md:min-h-0 text-sm text-accent hover:underline ml-3 shrink-0 disabled:opacity-50"
                  >
                    {props.t("settings.unblock")}
                  </button>
                </div>
              )}
            </For>
          </div>

          {/* Reports */}
          <div class="py-4">
            <div class="px-4 pb-3 text-sm text-neutral-500 uppercase">
              {props.t("settings.reports")}
            </div>
            <Show
              when={reports().length > 0}
              fallback={
                <div class="px-4 py-2 text-neutral-500">
                  {props.t("settings.noReports")}
                </div>
              }
            >
              <For each={reports()}>
                {(r) => (
                  <div class="px-4 py-3 border-t border-neutral-800">
                    <div class="flex items-center justify-between gap-3">
                      <span
                        class={
                          r.resolved_at
                            ? "text-xs text-neutral-500"
                            : "text-xs text-accent"
                        }
                      >
                        {r.resolved_at
                          ? props.t("settings.reportsResolved")
                          : props.t("settings.reportsOpen")}
                      </span>
                      <Show when={!r.resolved_at}>
                        <button
                          type="button"
                          onClick={() => handleResolve(r.id)}
                          disabled={isPending(`report:${r.id}`)}
                          class="min-h-11 md:min-h-0 text-sm text-accent hover:underline shrink-0 disabled:opacity-50"
                        >
                          {props.t("settings.resolveReport")}
                        </button>
                      </Show>
                    </div>
                    <Show when={r.target_ap_id}>
                      <div class="text-sm text-white truncate mt-1">
                        {r.target_ap_id}
                      </div>
                    </Show>
                    <Show when={r.content}>
                      <div class="text-sm text-neutral-400 mt-1 break-words">
                        {r.content}
                      </div>
                    </Show>
                    <Show when={r.reporter_ap_id}>
                      <div class="text-xs text-neutral-500 mt-1 truncate">
                        {r.reporter_ap_id}
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}

interface ModerationBlockFormProps {
  label: string;
  placeholder: string;
  addLabel: string;
  busy: boolean;
  onSubmit: (target: string, clearInput: () => void) => Promise<void>;
}

function ModerationBlockForm(props: ModerationBlockFormProps) {
  const [input, setInput] = createSignal("");
  const clearInput = () => setInput("");
  const submit = () => {
    const target = input().trim();
    if (!target || props.busy) return;
    return props.onSubmit(target, clearInput);
  };

  return (
    <div class="px-4 flex gap-2 mb-3">
      <input
        type="text"
        value={input()}
        onInput={(e) => setInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isComposingKey(e)) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder={props.placeholder}
        aria-label={props.label}
        class="flex-1 min-w-0 min-h-11 md:min-h-0 bg-neutral-800 rounded-lg px-3 py-2 text-white placeholder-neutral-500 outline-none focus:ring-2 focus:ring-accent"
      />
      <button
        type="button"
        onClick={submit}
        disabled={props.busy || input().trim().length === 0}
        class="min-h-11 md:min-h-0 px-4 py-2 bg-accent rounded-lg font-bold disabled:opacity-50"
      >
        {props.addLabel}
      </button>
    </div>
  );
}
