import { FFmpegError } from "./ffmpeg-error.ts";

export interface StoryVideoTransform {
  scale: number;
  position: { x: number; y: number };
  rotation: number; // Degrees
  displayScale: number; // Scale from the authoring canvas to the display
}

const VIDEO_METADATA_TIMEOUT = 15000;
export const STORY_VIDEO_DURATION_LIMIT = 60;
const STORY_VIDEO_DURATION_FALLBACK = 5;

// Metadata readout and Story display length have different contracts. An
// unavailable or invalid read still permits a five-second preview/export.
export function storyDurationFromMetadata(seconds: number | null): number {
  return seconds !== null && Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds, STORY_VIDEO_DURATION_LIMIT)
    : STORY_VIDEO_DURATION_FALLBACK;
}

// Probe browser metadata and return the Story preview/export duration.
// Unavailable metadata uses the policy fallback; timeout and abort reject.
export async function getVideoDuration(
  file: File,
  signal?: AbortSignal,
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new FFmpegError("Video inspection was cancelled"));
      return;
    }
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (duration: number, error?: FFmpegError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(objectUrl);
      if (error) reject(error);
      else resolve(duration);
    };
    const abort = () =>
      finish(5, new FFmpegError("Video inspection was cancelled"));
    video.onloadedmetadata = () =>
      finish(storyDurationFromMetadata(video.duration));
    video.onerror = () => finish(storyDurationFromMetadata(null));
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(
      () => finish(5, new FFmpegError("Video inspection timed out")),
      VIDEO_METADATA_TIMEOUT,
    );
    video.preload = "metadata";
    video.src = objectUrl;
  });
}
