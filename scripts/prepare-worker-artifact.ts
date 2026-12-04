import { createHash } from "node:crypto";

const MAX_WORKER_BYTES = 8 * 1024 * 1024;

export function assertWorkerArtifactSize(bytes: Uint8Array): void {
  if (bytes.length < 1 || bytes.length > MAX_WORKER_BYTES) {
    throw new Error("worker artifact size is outside the accepted range");
  }
}

export function sha256(bytes: Uint8Array): string {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

export function assertCopiedWorkerDigest(
  bytes: Uint8Array,
  expectedSha256: string,
): void {
  if (sha256(bytes) !== expectedSha256) {
    throw new Error("prepared Worker artifact digest mismatch");
  }
}
