// Custom error class for FFmpeg operations
export class FFmpegError extends Error {
  constructor(
    message: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "FFmpegError";
  }
}
