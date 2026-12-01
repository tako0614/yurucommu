export interface OAuthProvider {
  id: string;
  name: string;
  icon: string;
}

export interface AuthConfig {
  providers: OAuthProvider[];
  password_enabled: boolean;
}

export function shouldAutoStartTakosumiOidc(config: AuthConfig): boolean {
  return (
    !config.password_enabled &&
    config.providers.length === 1 &&
    config.providers[0]?.id === "takos"
  );
}

const AUTO_START_KEY = "yurucommu:oidc-auto-start-attempted";

function sessionStorageOrUndefined(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * Claims the one automatic Takosumi OIDC redirect allowed for this browser tab.
 *
 * Auto-start is what makes a passwordless deployment feel like one product, but
 * unguarded it cannot be escaped: the Takosumi session outlives our cookie, so
 * signing out re-renders the login screen, which redirects, which signs the
 * user straight back in. A failed round-trip loops the same way. Returning
 * false leaves the visible provider button as the manual path.
 */
export function claimTakosumiOidcAutoStart(
  storage: Storage | undefined = sessionStorageOrUndefined(),
): boolean {
  // Without durable tab state, a callback failure would start this flow again
  // on every page load. Keep the visible provider link as the manual path.
  if (!storage) return false;
  try {
    if (storage.getItem(AUTO_START_KEY) !== null) return false;
    storage.setItem(AUTO_START_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

/** Keeps sign-in manual after an explicit sign-out or a failed callback. */
export function suppressTakosumiOidcAutoStart(
  storage: Storage | undefined = sessionStorageOrUndefined(),
): void {
  try {
    storage?.setItem(AUTO_START_KEY, "1");
  } catch {
    // Auto-start is disabled when sessionStorage is unavailable.
  }
}
