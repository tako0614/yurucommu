import { getYurucommuApiTransport } from "./api.ts";
import { getAuthStrategy } from "./plugin.ts";

export function captureConnectionEndpoints(
  getPaths: () => readonly string[],
): () => boolean {
  const strategy = getAuthStrategy();
  const transport = getYurucommuApiTransport();
  // Plugin resolution runs before consumers build their request paths.
  const endpoints = getPaths().map((path) => ({
    path,
    url: transport.resolveUrl(path),
  }));
  return () =>
    getAuthStrategy() === strategy &&
    getYurucommuApiTransport() === transport &&
    endpoints.every(({ path, url }) => transport.resolveUrl(path) === url);
}
