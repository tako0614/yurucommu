import { createSignal, onCleanup, type Accessor } from "solid-js";
import type { Actor } from "../../types/index.ts";
import { fetchActor, follow, searchRemote } from "../../lib/api.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface ProfileQrActionsOptions {
  actor: Accessor<Pick<Actor, "ap_id" | "preferred_username" | "name">>;
  t: Translate;
}

/** Profile identity, lookup, and social actions after camera detection. */
export function useProfileQrActions({ actor, t }: ProfileQrActionsOptions) {
  const [copyStatus, setCopyStatus] = createSignal<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  const [lookingUp, setLookingUp] = createSignal(false);
  const [scanResult, setScanResult] = createSignal<Actor | null>(null);
  const [scanError, setScanError] = createSignal<string | null>(null);
  const [following, setFollowing] = createSignal(false);
  const [followSuccess, setFollowSuccess] = createSignal(false);
  // A private local or any remote account yields a pending follow request.
  const [followPending, setFollowPending] = createSignal(false);

  // Capture the domain once for the modal lifetime, as the scanner did.
  const currentDomain = window.location.host;
  const qrUrl = () =>
    `${window.location.origin}/profile/${encodeURIComponent(
      actor().ap_id,
    )}#${actor().preferred_username}`;

  onCleanup(() => clearTimeout(copyTimer));

  const resolveDecodedText = async (decodedText: string) => {
    setLookingUp(true);

    try {
      // The QR code uses this product's profile route and username hash.
      const url = new URL(decodedText);
      const scannedDomain = url.host;
      const pathMatch = url.pathname.match(/\/profile\/([^\/\?]+)/);
      const username = url.hash ? decodeURIComponent(url.hash.slice(1)) : null;

      if (!pathMatch) {
        setScanError(t("qr.invalidCode"));
        setLookingUp(false);
        return;
      }

      const identifier = decodeURIComponent(pathMatch[1]);

      if (scannedDomain === currentDomain) {
        try {
          const actorData = await fetchActor(identifier);
          setScanResult(actorData);
        } catch (localErr: unknown) {
          console.error("QR local user fetch failed", localErr);
          setScanError(t("qr.lookupFailed"));
        }
      } else if (username) {
        const webfingerAddress = `@${username}@${scannedDomain}`;
        try {
          const results = await searchRemote(webfingerAddress);
          if (results.length > 0) {
            setScanResult(results[0]);
          } else {
            setScanError(t("qr.userNotFound"));
          }
        } catch (remoteErr: unknown) {
          console.error("QR remote search failed", remoteErr);
          setScanError(t("qr.lookupFailed"));
        }
      } else {
        setScanError(t("qr.invalidCode"));
      }
    } catch (err: unknown) {
      console.error("QR parse error", err);
      setScanError(t("qr.invalidCode"));
    } finally {
      setLookingUp(false);
    }
  };

  const handleFollow = async () => {
    const result = scanResult();
    if (!result || following()) return;

    setFollowing(true);
    try {
      const { status } = await follow(result.ap_id);
      if (status === "pending") setFollowPending(true);
      else setFollowSuccess(true);
    } catch (err) {
      console.error("Failed to follow:", err);
      setScanError(t("qr.followFailed"));
    } finally {
      setFollowing(false);
    }
  };

  const announceCopy = (message: string) => {
    clearTimeout(copyTimer);
    setCopyStatus(null);
    queueMicrotask(() => setCopyStatus(message));
    copyTimer = setTimeout(() => setCopyStatus(null), 1800);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${actor().name || actor().preferred_username}'s profile`,
          url: qrUrl(),
        });
      } catch {
        // User cancelled sharing
      }
    } else {
      // Fallback: copy to clipboard and only report success when the write succeeds.
      try {
        if (!navigator.clipboard?.writeText) {
          throw new Error("Clipboard unavailable");
        }
        await navigator.clipboard.writeText(qrUrl());
        announceCopy(t("settings.linkCopied"));
      } catch {
        announceCopy(t("common.error"));
      }
    }
  };

  const resetScanState = () => {
    setScanResult(null);
    setScanError(null);
    setFollowSuccess(false);
    setFollowPending(false);
    setLookingUp(false);
  };

  return {
    copyStatus,
    lookingUp,
    scanResult,
    scanError,
    setScanError,
    following,
    followSuccess,
    followPending,
    qrUrl,
    resolveDecodedText,
    handleFollow,
    handleShare,
    resetScanState,
  };
}
