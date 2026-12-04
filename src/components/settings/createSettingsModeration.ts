import { createSignal, onMount } from "solid-js";
import {
  ApiError,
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
import type { Translate } from "../../lib/i18n.tsx";

export function createSettingsModeration(t: Translate) {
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
        setError(t("common.error"));
      }
    } finally {
      setLoading(false);
    }
  };

  onMount(loadAll);

  const addBlockedTarget =
    <Item>(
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
        setError(t("common.error"));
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
        setError(t("common.error"));
      }
    });

  const handleUnblockActor = (apId: string) =>
    withPending(`actor:${apId}`, async () => {
      try {
        await unblockActor(apId);
        setActors((prev) => prev.filter((a) => a.actor_ap_id !== apId));
      } catch (e) {
        console.error("Failed to unblock actor:", e);
        setError(t("common.error"));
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
        setError(t("common.error"));
      }
    });

  return {
    domains,
    actors,
    reports,
    loading,
    forbidden,
    error,
    busy,
    isPending,
    handleAddDomain,
    handleAddActor,
    handleUnblockDomain,
    handleUnblockActor,
    handleResolve,
  };
}
