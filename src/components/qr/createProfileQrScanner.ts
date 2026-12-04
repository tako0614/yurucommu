import {
  createEffect,
  createSignal,
  on,
  onCleanup,
  type Accessor,
} from "solid-js";
// Type-only: the ~300KB html5-qrcode runtime is dynamically imported inside
// startScanner() so it loads ONLY when the user opens the scanner tab, instead
// of being bundled with this modal's chunk.
import type { Html5Qrcode } from "html5-qrcode";
import type { Actor } from "../../types/index.ts";
import type { Translate } from "../../lib/i18n.tsx";

interface ProfileQrScannerOptions {
  tab: Accessor<"myqr" | "scan">;
  scannerContainer: Accessor<HTMLDivElement | undefined>;
  scanResult: Accessor<Actor | null>;
  setScanError: (message: string | null) => void;
  resolveDecodedText: (decodedText: string) => Promise<void>;
  t: Translate;
}

export function createProfileQrScanner() {
  const [scanning, setScanning] = createSignal(false);
  let scannerRef: Html5Qrcode | null = null;

  const stopScannerSafely = async () => {
    if (!scannerRef) return;

    try {
      await scannerRef.stop();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!message.toLowerCase().includes("not running")) {
        console.warn("Failed to stop QR scanner:", err);
      }
    }
  };

  const observe = ({
    tab,
    scannerContainer,
    scanResult,
    setScanError,
    resolveDecodedText,
    t,
  }: ProfileQrScannerOptions) => {
    // Stop the camera when the modal unmounts.
    onCleanup(() => {
      void stopScannerSafely();
    });

    // Start/stop scanner when the tab changes. Track ONLY `tab`: startScanner()
    // writes setScanning(true) synchronously (before its first await), so a bare
    // effect that also read scanning()/scanResult() would re-trigger itself. `on`
    // keeps those reads untracked so this fires once per tab change.
    createEffect(
      on(tab, (current) => {
        if (current === "scan" && !scanning() && !scanResult()) {
          startScanner();
        } else if (current !== "scan" && scannerRef) {
          void stopScannerSafely();
          setScanning(false);
        }
      }),
    );

    const startScanner = async () => {
      if (!scannerContainer()) return;

      setScanError(null);
      setScanning(true);

      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        const html5QrCode = new Html5Qrcode("qr-scanner");
        scannerRef = html5QrCode;

        await html5QrCode.start(
          { facingMode: "environment" },
          {
            fps: 10,
            qrbox: { width: 250, height: 250 },
          },
          async (decodedText) => {
            // Stop scanning on success
            await html5QrCode.stop();
            setScanning(false);
            await resolveDecodedText(decodedText);
          },
          () => {}, // ignore errors during scanning
        );
      } catch (err) {
        console.error("Failed to start scanner:", err);
        setScanError(t("qr.cameraError"));
        setScanning(false);
      }
    };

    return { scanning, startScanner };
  };

  return { observe };
}
