import type { Component } from "solid-js";
import {
  type ApiTransport,
  type AuthStrategy,
  type FrontendPluginContextV1,
  type SlotEntry,
  type YurucommuFrontendPluginV1,
  YURUCOMMU_FRONTEND_PLUGIN_API_VERSION,
} from "./plugin-contract.ts";
import { DefaultSelfHostedStrategy } from "./self-hosted-auth.ts";

class DefaultSelfHostedTransport implements ApiTransport {
  readonly credentials: RequestCredentials = "include";

  resolveUrl(path: string): string {
    return path;
  }

  getAuthHeaders(_path: string): Record<string, string> {
    return {};
  }
}

let activePlugins: YurucommuFrontendPluginV1[] = [];
let pluginSetupDone = false;
let cachedStrategy: AuthStrategy | null = null;
let cachedTransport: ApiTransport | null = null;
let cachedSlots: Map<string, Component<Record<string, unknown>>[]> | null =
  null;

function ensurePluginVersion(plugin: YurucommuFrontendPluginV1): void {
  if (plugin.apiVersion !== YURUCOMMU_FRONTEND_PLUGIN_API_VERSION) {
    throw new Error(
      `[yurucommu] frontend plugin "${plugin.name}" uses unsupported apiVersion=${plugin.apiVersion}. ` +
        `Expected ${YURUCOMMU_FRONTEND_PLUGIN_API_VERSION}.`,
    );
  }
}

function ensurePluginSetup(): void {
  if (pluginSetupDone) return;
  const context: FrontendPluginContextV1 = {
    pluginCount: activePlugins.length,
  };
  for (const plugin of activePlugins) {
    plugin.setup?.(context);
  }
  pluginSetupDone = true;
}

function invalidatePluginResolutions(): void {
  pluginSetupDone = false;
  cachedStrategy = null;
  cachedTransport = null;
  cachedSlots = null;
}

export function registerYurucommuFrontendPlugin(
  plugin: YurucommuFrontendPluginV1,
): void {
  ensurePluginVersion(plugin);
  activePlugins.push(plugin);
  invalidatePluginResolutions();
}

export function setYurucommuFrontendPlugins(
  plugins: YurucommuFrontendPluginV1[],
): void {
  activePlugins = [];
  for (const plugin of plugins) {
    registerYurucommuFrontendPlugin(plugin);
  }
}

export function clearYurucommuFrontendPlugin(): void {
  activePlugins = [];
  invalidatePluginResolutions();
}

export function getAuthStrategy(): AuthStrategy {
  if (cachedStrategy) return cachedStrategy;
  ensurePluginSetup();
  let strategy: AuthStrategy | null = null;
  for (const plugin of activePlugins) {
    if (plugin.createAuthStrategy) {
      strategy = plugin.createAuthStrategy();
    }
  }
  cachedStrategy = strategy ?? new DefaultSelfHostedStrategy();
  return cachedStrategy;
}

export function getApiTransport(): ApiTransport {
  if (cachedTransport) return cachedTransport;
  ensurePluginSetup();
  let transport: ApiTransport | null = null;
  for (const plugin of activePlugins) {
    if (plugin.createApiTransport) {
      transport = plugin.createApiTransport();
    }
  }
  cachedTransport = transport ?? new DefaultSelfHostedTransport();
  return cachedTransport;
}

function buildSlotCache(): Map<string, Component<Record<string, unknown>>[]> {
  ensurePluginSetup();
  const map = new Map<string, SlotEntry[]>();
  for (const plugin of activePlugins) {
    const entries = plugin.getSlotEntries?.();
    if (!entries) continue;
    for (const [slotName, slotEntries] of Object.entries(entries)) {
      const existing = map.get(slotName) ?? [];
      existing.push(...slotEntries);
      map.set(slotName, existing);
    }
  }
  const result = new Map<string, Component<Record<string, unknown>>[]>();
  for (const [name, entries] of map) {
    entries.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    result.set(
      name,
      entries.map((e) => e.component),
    );
  }
  return result;
}

export function getSlotComponents(
  slotName: string,
): Component<Record<string, unknown>>[] {
  if (!cachedSlots) {
    cachedSlots = buildSlotCache();
  }
  return cachedSlots.get(slotName) ?? [];
}
