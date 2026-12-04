import { createSignal, onMount } from "solid-js";
import { apiFetch } from "../lib/api.ts";
import {
  claimTakosumiOidcAutoStart,
  shouldAutoStartTakosumiOidc,
  type AuthConfig,
} from "../lib/auth-config.ts";

export function createLoginMethodDiscovery() {
  const [authConfig, setAuthConfig] = createSignal<AuthConfig | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [authConfigError, setAuthConfigError] = createSignal(false);

  const loadAuthConfig = async () => {
    setLoading(true);
    setAuthConfigError(false);
    try {
      const res = await apiFetch("/api/auth/providers");
      if (!res.ok) {
        throw new Error(`Failed to load auth providers: ${res.status}`);
      }
      const data = (await res.json()) as AuthConfig;
      if (shouldAutoStartTakosumiOidc(data) && claimTakosumiOidcAutoStart()) {
        window.location.assign("/api/auth/login/takos");
        return;
      }
      setAuthConfig(data);
    } catch (err) {
      console.error("Failed to load auth providers:", err);
      setAuthConfig(null);
      setAuthConfigError(true);
    }
    setLoading(false);
  };
  onMount(() => void loadAuthConfig());

  const hasOAuth = () => {
    const config = authConfig();
    return config && config.providers.length > 0;
  };
  const hasPassword = () => authConfig()?.password_enabled;

  const oauthProviders = () => authConfig()!.providers;

  return {
    loading,
    authConfigError,
    loadAuthConfig,
    hasOAuth,
    hasPassword,
    oauthProviders,
  };
}
