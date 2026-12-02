import type { Component } from "solid-js";
import type { ApiTransport } from "@takosjp/yurucommu-api";
import type { Actor } from "../types/index.ts";
import type { TranslationKey } from "../i18n/state.ts";

export type { ApiTransport } from "@takosjp/yurucommu-api";

export const YURUCOMMU_FRONTEND_PLUGIN_API_VERSION = 1 as const;

type CustomSlotName = string & Record<never, never>;
export type SlotName =
  | "timeline.between-posts"
  | "right-sidebar.below-recommendations"
  | CustomSlotName;

export interface SlotEntry {
  component: Component<Record<string, unknown>>;
  priority?: number;
}

export type DeploymentMode = "hosted" | "self-hosted";

export interface HostedUserInfo {
  id: string;
  username?: string;
  subdomain?: string;
  status?: string;
  allowed?: boolean;
}

export interface HostedInstance {
  id: string;
  subdomain: string;
  username: string;
  status: string;
  instance_url: string | null;
  last_selected_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface InstanceHealthChecks {
  worker_exists: boolean;
  d1_exists: boolean;
  r2_exists: boolean;
  kv_exists: boolean;
  runtime_health_ok: boolean;
}

export interface InstanceHealth {
  checks: InstanceHealthChecks;
  check_mode: "cf_sync";
  timeout_ms: number;
  retries: number;
  effective_state:
    "active" | "missing" | "provisioning" | "updating" | "failed" | "blocked";
  reasons: string[];
  checked_at: string;
}

export interface AuthCheckResult {
  actor: Actor | null;
  hostedUser: HostedUserInfo | null;
  needsSetup: boolean;
  instancePending: boolean;
  instanceMissing: boolean;
  instanceBlocked: boolean;
  instanceHealth: InstanceHealth | null;
  instances: HostedInstance[];
  selectedInstanceId: string | null;
}

export interface LoginResult {
  redirect?: string;
  success?: boolean;
  // A ready-to-display (possibly server-provided) error message.
  error?: string;
  // An i18n key for a client-side error, resolved by the caller which holds the
  // translator. Lets a strategy report errors without depending on i18n.
  errorKey?: TranslationKey;
}

export interface AuthStrategy {
  readonly mode: DeploymentMode;
  checkAuth(): Promise<AuthCheckResult>;
  login(password?: string): Promise<LoginResult>;
  logout(): Promise<void>;
  extractTokenFromUrl(): boolean;
  completeSetup?(username: string): Promise<boolean>;
  selectInstance?(instanceId: string): Promise<void>;
  rebuildInstance?(instanceId: string): Promise<boolean>;
}

export interface FrontendPluginContextV1 {
  readonly pluginCount: number;
}

export interface YurucommuFrontendPluginV1 {
  apiVersion: typeof YURUCOMMU_FRONTEND_PLUGIN_API_VERSION;
  name: string;
  setup?: (ctx: FrontendPluginContextV1) => void;
  createAuthStrategy?: () => AuthStrategy;
  createApiTransport?: () => ApiTransport;
  getSlotEntries?: () => Record<string, SlotEntry[]>;
}
