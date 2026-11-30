import { lstat, open, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join } from "node:path";

const COMMIT_PATTERN = /^[0-9a-f]{40}$/u;
/** Bound private-file ancestor inspection so a malformed path cannot force an unbounded walk. */
const MAX_PRIVATE_PATH_ANCESTORS = 256;
const MAX_GIT_MARKER_BYTES = 64 * 1024;

export async function readSecretFile(
  path: string,
  label: string,
): Promise<string> {
  return readPrivateFile(path, label, false);
}

/** Read one operator-private regular file without following a symlink. */
export async function readPrivateFile(
  path: string,
  label: string,
  allowMultiline: boolean,
  beforeRead?: () => void | Promise<void>,
): Promise<string> {
  if (!path.startsWith("/")) {
    throw new Error(`${label} file path must be absolute`);
  }
  const canonicalPath = await realpath(path).catch(() => undefined);
  if (!canonicalPath || canonicalPath !== path) {
    throw new Error(`${label} file path must be canonical and non-symlink`);
  }
  const ancestorIdentity = await inspectPrivatePathAncestors(
    canonicalPath,
    label,
  );
  const linkMetadata = await lstat(canonicalPath).catch(() => undefined);
  if (!linkMetadata?.isFile() || linkMetadata.isSymbolicLink()) {
    throw new Error(`${label} file must be a regular non-symlink file`);
  }
  assertPrivateFileMetadata(linkMetadata, label);
  const handle = await open(
    canonicalPath,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => undefined);
  if (!handle) throw new Error(`${label} file is missing`);
  try {
    const before = await handle.stat();
    assertPrivateFileMetadata(before, label);
    if (!sameFileIdentity(linkMetadata, before)) {
      throw new Error(`${label} file changed before read`);
    }
    await beforeRead?.();
    const value = await handle.readFile({ encoding: "utf8" });
    const after = await handle.stat();
    assertPrivateFileMetadata(after, label);
    if (!sameFileIdentity(before, after)) {
      throw new Error(`${label} file changed during read`);
    }
    const pathAfter = await lstat(canonicalPath).catch(() => undefined);
    if (!pathAfter || !sameFileIdentity(before, pathAfter)) {
      throw new Error(`${label} file path changed during read`);
    }
    const canonicalAfter = await realpath(canonicalPath).catch(() => undefined);
    if (canonicalAfter !== canonicalPath) {
      throw new Error(`${label} file path changed during read`);
    }
    await assertPrivatePathAncestorsStable(ancestorIdentity, label);
    const trimmed = value.trim();
    if (!trimmed || (!allowMultiline && /[\r\n]/u.test(trimmed))) {
      throw new Error(`${label} file was empty or multiline`);
    }
    return trimmed;
  } finally {
    await handle.close();
  }
}

/** Test-only seam for deterministic identity-race regression coverage. */
export async function readPrivateFileForTest(
  path: string,
  label: string,
  allowMultiline: boolean,
  beforeRead: () => void | Promise<void>,
): Promise<string> {
  return readPrivateFile(path, label, allowMultiline, beforeRead);
}

interface PrivatePathAncestorIdentity {
  readonly path: string;
  readonly metadata: Awaited<ReturnType<typeof lstat>>;
}

/**
 * Private credentials must not live in any source checkout, including a
 * linked Git worktree.  Do not use a product-specific prefix: an operator may
 * keep repos under any directory.  `lstat` deliberately does not follow a
 * `.git` file indirection, so both repository directories and worktree files
 * are treated as a source boundary.  The returned directory identities are
 * rechecked after reading the credential to close a marker/path replacement
 * race.
 */
async function inspectPrivatePathAncestors(
  canonicalPath: string,
  label: string,
): Promise<readonly PrivatePathAncestorIdentity[]> {
  const identities: PrivatePathAncestorIdentity[] = [];
  let current = dirname(canonicalPath);
  for (let depth = 0; depth < MAX_PRIVATE_PATH_ANCESTORS; depth += 1) {
    const metadata = await lstat(current).catch(() => undefined);
    if (!metadata?.isDirectory() || metadata.isSymbolicLink()) {
      throw new Error(`${label} file has an invalid parent directory`);
    }
    const gitMarker = await lstat(join(current, ".git")).catch(() => undefined);
    if (gitMarker || (await isBareGitRepositoryDirectory(current))) {
      throw new Error(
        `${label} file must be outside Git repositories and worktrees`,
      );
    }
    identities.push({ path: current, metadata });
    const parent = dirname(current);
    if (parent === current) return identities;
    current = parent;
  }
  throw new Error(
    `${label} file parent path exceeded the bounded ancestor limit`,
  );
}

async function assertPrivatePathAncestorsStable(
  identities: readonly PrivatePathAncestorIdentity[],
  label: string,
): Promise<void> {
  for (const identity of identities) {
    const current = await lstat(identity.path).catch(() => undefined);
    if (!current || !samePathIdentity(identity.metadata, current)) {
      throw new Error(`${label} file parent path changed during read`);
    }
    const gitMarker = await lstat(join(identity.path, ".git")).catch(
      () => undefined,
    );
    if (gitMarker || (await isBareGitRepositoryDirectory(identity.path))) {
      throw new Error(`${label} file Git boundary changed during read`);
    }
  }
}

/**
 * Bare repositories do not have a `.git` child. Require the bounded
 * HEAD/config/objects/refs layout plus a `[core] bare = true` declaration so
 * an ordinary operator directory with similarly named files is not rejected.
 */
async function isBareGitRepositoryDirectory(path: string): Promise<boolean> {
  const [head, config, objects, refs] = await Promise.all(
    ["HEAD", "config", "objects", "refs"].map((name) =>
      lstat(join(path, name)).catch(() => undefined),
    ),
  );
  if (
    !head?.isFile() ||
    head.isSymbolicLink() ||
    !config?.isFile() ||
    config.isSymbolicLink() ||
    !objects?.isDirectory() ||
    objects.isSymbolicLink() ||
    !refs?.isDirectory() ||
    refs.isSymbolicLink()
  ) {
    return false;
  }
  if (head.size > MAX_GIT_MARKER_BYTES || config.size > MAX_GIT_MARKER_BYTES) {
    return false;
  }
  const [headText, configText] = await Promise.all([
    readGitMarkerFile(join(path, "HEAD"), head),
    readGitMarkerFile(join(path, "config"), config),
  ]);
  if (!headText || !configText) return false;
  const headValue = headText.trim();
  if (
    !/^ref:\s+refs\/[A-Za-z0-9._/-]+$/u.test(headValue) &&
    !COMMIT_PATTERN.test(headValue)
  ) {
    return false;
  }
  let section = "";
  for (const line of configText.split(/\r?\n/u)) {
    const sectionMatch = /^\s*\[([^\]]+)\]\s*$/u.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1]!.toLowerCase();
      continue;
    }
    if (
      section === "core" &&
      /^\s*bare\s*=\s*true\s*(?:[#;].*)?$/iu.test(line)
    ) {
      return true;
    }
  }
  return false;
}

async function readGitMarkerFile(
  path: string,
  metadata: Awaited<ReturnType<typeof lstat>>,
): Promise<string | undefined> {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => undefined);
  if (!handle) return undefined;
  try {
    const before = await handle.stat();
    if (
      !sameFileIdentity(metadata, before) ||
      before.size > MAX_GIT_MARKER_BYTES
    )
      return undefined;
    const value = await handle.readFile({ encoding: "utf8" });
    const after = await handle.stat();
    if (!sameFileIdentity(before, after)) return undefined;
    return value;
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

function assertPrivateFileMetadata(
  metadata: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} file must be a regular non-symlink file`);
  }
  if ((Number(metadata.mode) & 0o077) !== 0) {
    throw new Error(`${label} file must not be group/world accessible`);
  }
  const uid =
    typeof process.getuid === "function" ? process.getuid() : undefined;
  if (uid !== undefined && metadata.uid !== uid) {
    throw new Error(`${label} file must be owned by the current user`);
  }
  if (metadata.nlink !== 1) {
    throw new Error(`${label} file must have one hard link`);
  }
}

function sameFileIdentity(
  left: Awaited<ReturnType<typeof lstat>>,
  right: Awaited<ReturnType<typeof lstat>>,
): boolean {
  return samePathIdentity(left, right);
}

function samePathIdentity(
  left: Awaited<ReturnType<typeof lstat>>,
  right: Awaited<ReturnType<typeof lstat>>,
): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.uid === right.uid &&
    left.mode === right.mode &&
    left.size === right.size &&
    left.nlink === right.nlink &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}
