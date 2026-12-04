type EmbeddedAsset = { contentType: string; body: string };
export type EmbeddedAssets = Record<string, EmbeddedAsset>;

export function contentTypeFor(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".json")) return "application/json; charset=utf-8";
  // The media type the W3C Web App Manifest spec registers for manifests.
  if (path.endsWith(".webmanifest")) return "application/manifest+json";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".ico")) return "image/x-icon";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".woff2")) return "font/woff2";
  if (path.endsWith(".woff")) return "font/woff";
  if (path.endsWith(".ttf")) return "font/ttf";
  if (path.endsWith(".wasm")) return "application/wasm";
  return "application/octet-stream";
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }
  return btoa(binary);
}

export function encodeEmbeddedAsset(
  path: string,
  bytes: Uint8Array,
): EmbeddedAsset {
  return { contentType: contentTypeFor(path), body: bytesToBase64(bytes) };
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isNavigationRequest(request: Request): boolean {
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    (request.headers.get("accept") ?? "").includes("text/html")
  );
}

function hasFileExtension(pathname: string): boolean {
  const segment = pathname.split("/").pop() ?? "";
  return segment.includes(".");
}

function resolveAssetPath(request: Request): string {
  const url = new URL(request.url);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "" || pathname === "/") return "index.html";
  if (pathname.endsWith("/")) pathname += "index.html";
  return pathname.startsWith("/") ? pathname.slice(1) : pathname;
}

// Only Vite's fingerprinted output under assets/ can be cached forever. The
// files copied from public/ keep fixed names (the web app manifest, its icons,
// the push service worker), so a year-long immutable cache would pin a phone's
// home-screen icon and manifest to the first version it ever fetched.
function cacheControlFor(assetPath: string): string {
  if (assetPath === "index.html") return "no-cache";
  if (assetPath.startsWith("assets/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

export function createEmbeddedAssetsFetcher(assets: EmbeddedAssets) {
  // Request-path lookups must use only own entries. A plain object literal
  // would answer /constructor or /__proto__ with an Object.prototype member.
  const embeddedAssets: EmbeddedAssets = Object.assign(
    Object.create(null),
    assets,
  );

  function createAssetResponse(assetPath: string, request: Request): Response {
    const asset = embeddedAssets[assetPath];
    if (!asset) return new Response("Not found", { status: 404 });
    const body = request.method === "HEAD" ? null : decodeBase64(asset.body);
    return new Response(body, {
      headers: {
        "content-type": asset.contentType,
        "cache-control": cacheControlFor(assetPath),
      },
    });
  }

  return {
    async fetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const assetPath = resolveAssetPath(request);
      const resolvedAsset = embeddedAssets[assetPath]
        ? assetPath
        : !hasFileExtension(assetPath) && isNavigationRequest(request)
          ? "index.html"
          : undefined;
      if (!resolvedAsset) return new Response("Not found", { status: 404 });
      return createAssetResponse(resolvedAsset, request);
    },
  };
}
