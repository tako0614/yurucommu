import type { ApiTransport } from "@takosjp/yurucommu-api";
import type { AuthStrategy } from "./plugin.ts";

/** Memory-only ownership of a staged upload, never an authentication token. */
export type MediaUploadScope = {
  actorApId: string;
  authEpoch: number;
  instanceId: string | null;
  hostedUserId: string | null;
  strategy: AuthStrategy;
  transport: ApiTransport;
  uploadUrl: string;
  postUrl: string;
};

export type UploadedMedia = {
  url?: string;
  r2_key: string;
  content_type: string;
  preview: string;
  // ActivityPub-standard alt text (`name` on a Document attachment).
  name?: string;
  // These fields are local to the open composer and never sent or persisted.
  uploadId?: string;
  sourceFile?: File;
  expires_at?: string;
  needsReupload?: boolean;
  uploadScope?: MediaUploadScope;
};

export function mediaNeedsReupload(
  media: UploadedMedia,
  now = Date.now(),
): boolean {
  const deadline = media.expires_at ? Date.parse(media.expires_at) : NaN;
  return (
    media.needsReupload === true ||
    (Number.isFinite(deadline) && deadline <= now)
  );
}
