import type { Actor } from "../types/index.ts";
import { fetchWithTimeout } from "./fetch-with-timeout.ts";
import type {
  AuthCheckResult,
  AuthStrategy,
  LoginResult,
} from "./plugin-contract.ts";

const EMPTY_RESULT: AuthCheckResult = {
  actor: null,
  hostedUser: null,
  needsSetup: false,
  instancePending: false,
  instanceMissing: false,
  instanceBlocked: false,
  instanceHealth: null,
  instances: [],
  selectedInstanceId: null,
};

export class DefaultSelfHostedStrategy implements AuthStrategy {
  readonly mode = "self-hosted" as const;

  async checkAuth(): Promise<AuthCheckResult> {
    const res = await fetchWithTimeout("/api/auth/me", {
      credentials: "include",
    });
    if (res.ok) {
      const data = (await res.json()) as { actor?: { ap_id?: unknown } };
      if (
        !data.actor ||
        typeof data.actor.ap_id !== "string" ||
        !data.actor.ap_id
      ) {
        throw new Error("auth check returned no identifiable actor");
      }
      // Preserve the received object at the V1 plugin boundary, which uses Actor.
      return { ...EMPTY_RESULT, actor: data.actor as Actor };
    }
    // A genuine 401/403 means "not signed in" → fall through to LoginScreen.
    if (res.status === 401 || res.status === 403) {
      return EMPTY_RESULT;
    }
    // Any other failure (5xx, unexpected status) is a backend problem, not an
    // unauthenticated user. Throw so checkAuthAtom sets authError and the
    // AuthErrorScreen + retry renders instead of silently showing LoginScreen.
    throw new Error(`auth check failed (status ${res.status})`);
  }

  async login(password?: string): Promise<LoginResult> {
    if (!password) {
      return { errorKey: "auth.passwordRequired" };
    }
    try {
      const res = await fetchWithTimeout("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ password }),
      });
      if (res.status === 401) return { errorKey: "auth.invalidPassword" };
      if (res.status === 429) return { errorKey: "auth.loginRateLimited" };
      if (!res.ok) return { errorKey: "auth.loginFailed" };

      const data = (await res.json()) as { success?: boolean } | null;
      return data?.success === true
        ? { success: true }
        : { errorKey: "auth.loginFailed" };
    } catch {
      return { errorKey: "auth.networkError" };
    }
  }

  async logout(): Promise<void> {
    const response = await fetchWithTimeout("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    if (!response.ok) {
      throw new Error(
        `logout acknowledgement failed (status ${response.status})`,
      );
    }
  }

  extractTokenFromUrl(): boolean {
    return false;
  }
}

// Product-internal: custom plugins retain their existing logout contract.
// Their mode alone does not make an absent actor proof of local sign-out.
export function isDefaultSelfHostedAuthStrategy(
  strategy: AuthStrategy,
): boolean {
  return strategy instanceof DefaultSelfHostedStrategy;
}
