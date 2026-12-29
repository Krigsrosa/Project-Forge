import { requestUrl } from "obsidian";
import type {
  ExternalProviderId,
  IntegrationPermission,
  IntegrationUserConfig,
  ProjectForgeSettings,
} from "../models/types";
import type { CredentialStore } from "./CredentialStore";

export type IntegrationAuthType = "none" | "pat" | "oauth-token";

export interface IntegrationConfigField {
  key: string;
  label: string;
  description: string;
  placeholder: string;
}

export interface IntegrationHttpRequest {
  url: string;
  method?: "GET" | "POST" | "OPTIONS";
  headers?: Record<string, string>;
  body?: string;
}

export interface IntegrationHttpResponse {
  status: number;
  text: string;
  json: unknown;
}

export type IntegrationHttpClient = (
  req: IntegrationHttpRequest,
) => Promise<IntegrationHttpResponse>;

export interface IntegrationConnectionResult {
  ok: boolean;
  message: string;
  scopeLabel?: string;
}

export interface ExternalWorkItem {
  externalId: string;
  title: string;
  url: string;
  status: string;
  dueDate: string | null;
  assignee: string;
  provider: ExternalProviderId;
}

export interface IntegrationContext {
  config: IntegrationUserConfig;
  token: string | null;
  http: IntegrationHttpClient;
}

/**
 * Pluggable interface for optional external system connectors (GitHub, GitLab,
 * Google Drive, Microsoft SharePoint, Microsoft Planner, Microsoft Teams, or
 * community-built adapters).
 *
 * No adapter is ever required for core Project Forge functionality.
 */
export interface IntegrationAdapter {
  readonly id: ExternalProviderId;
  readonly name: string;
  readonly description: string;
  readonly authType: IntegrationAuthType;
  readonly supportedPermissions: readonly IntegrationPermission[];
  readonly allowedHosts: readonly string[];
  readonly configFields: readonly IntegrationConfigField[];

  /** Pure offline URL recognition. */
  matchesUrl(url: string): boolean;
  /** Pure offline external reference extraction (e.g. `owner/repo`). */
  parseReference(url: string): string;
  /** Optional opt-in live connection verification. */
  testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult>;
  /** Optional opt-in read-only work item / document preview fetch. */
  fetchExternalItems(
    context: IntegrationContext,
    externalRef: string,
  ): Promise<ExternalWorkItem[]>;
}

export function createDefaultIntegrationUserConfig(): IntegrationUserConfig {
  return {
    enabled: false,
    consentGranted: false,
    consentGrantedAt: null,
    permissions: [],
    options: {},
  };
}

/**
 * Default cross-platform HTTP client backed by Obsidian's public `requestUrl`
 * API (works on both Desktop and Mobile without CORS restrictions).
 */
export const obsidianHttpClient: IntegrationHttpClient = async (req) => {
  const response = await requestUrl({
    url: req.url,
    method: req.method ?? "GET",
    headers: req.headers,
    body: req.body,
    throw: false,
  });
  let parsedJson: unknown;
  try {
    parsedJson = response.json;
  } catch {
    parsedJson = null;
  }
  return {
    status: response.status,
    text: response.text ?? "",
    json: parsedJson,
  };
};

/**
 * Enforces an adapter's host allowlist before sending any HTTP request with a
 * session token, preventing credential exfiltration to unexpected domains.
 */
export function assertHostAllowed(
  url: string,
  allowedHosts: readonly string[],
  customAllowedHost?: string,
): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Refused malformed integration request URL.`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      `Integration requests must use HTTPS (blocked "${parsed.protocol}").`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  const extraHost = customAllowedHost
    ? extractHostSafe(customAllowedHost)
    : null;
  const allowList = extraHost ? [...allowedHosts, extraHost] : allowedHosts;

  const allowed = allowList.some((pattern) => {
    const clean = pattern.trim().toLowerCase();
    if (!clean) return false;
    if (clean.startsWith("*.")) {
      const suffix = clean.slice(1);
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === clean;
  });

  if (!allowed) {
    throw new Error(
      `Blocked integration request to non-allowlisted host "${host}".`,
    );
  }
}

function isPrivateOrLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(lower)) {
    return true;
  }
  return false;
}

function extractHostSafe(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

/**
 * Central registry managing optional external integration adapters with
 * explicit opt-in consent, independent per-adapter configuration, permission
 * checks, host allowlisting, and session-only credentials.
 */
export class IntegrationRegistry {
  private readonly adapters = new Map<ExternalProviderId, IntegrationAdapter>();
  private readonly getSettings: () => ProjectForgeSettings;
  private readonly credentials: CredentialStore;
  private readonly httpClient: IntegrationHttpClient;

  constructor(
    getSettings: () => ProjectForgeSettings,
    credentials: CredentialStore,
    httpClient: IntegrationHttpClient = obsidianHttpClient,
  ) {
    this.getSettings = getSettings;
    this.credentials = credentials;
    this.httpClient = httpClient;
  }

  register(adapter: IntegrationAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  getAdapter(id: ExternalProviderId): IntegrationAdapter | null {
    return this.adapters.get(id) ?? null;
  }

  getAllAdapters(): IntegrationAdapter[] {
    return [...this.adapters.values()];
  }

  getAdapterConfig(id: ExternalProviderId): IntegrationUserConfig {
    const existing = this.getSettings().integrationConfigs[id];
    return existing
      ? {
          ...existing,
          permissions: [...existing.permissions],
          options: { ...existing.options },
        }
      : createDefaultIntegrationUserConfig();
  }

  isAdapterReady(
    id: ExternalProviderId,
    requiredPermission: IntegrationPermission,
  ): boolean {
    try {
      this.assertAdapterAllowed(id, requiredPermission);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Enforces explicit opt-in consent and permission gates before any external
   * network request can execute.
   */
  assertAdapterAllowed(
    id: ExternalProviderId,
    requiredPermission: IntegrationPermission,
  ): { adapter: IntegrationAdapter; config: IntegrationUserConfig } {
    const settings = this.getSettings();
    if (!settings.externalIntegrationsEnabled) {
      throw new Error(
        "External integrations are disabled. Enable them explicitly in Settings → Project Forge → External Integrations.",
      );
    }

    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new Error(`Integration adapter "${id}" is not registered.`);
    }

    const config = this.getAdapterConfig(id);
    if (!config.enabled) {
      throw new Error(
        `${adapter.name} integration is disabled. Enable it independently first.`,
      );
    }

    if (!config.consentGranted) {
      throw new Error(
        `Explicit user consent is required before ${adapter.name} can connect externally.`,
      );
    }

    if (!config.permissions.includes(requiredPermission)) {
      throw new Error(
        `Permission "${requiredPermission}" has not been granted for ${adapter.name}.`,
      );
    }

    return { adapter, config };
  }

  async testAdapterConnection(
    id: ExternalProviderId,
  ): Promise<IntegrationConnectionResult> {
    const { adapter, config } = this.assertAdapterAllowed(id, "read:metadata");
    const safeHttp = this.createGuardedHttpClient(adapter, config);
    return adapter.testConnection({
      config,
      token: this.credentials.getToken(id),
      http: safeHttp,
    });
  }

  async fetchAdapterItems(
    id: ExternalProviderId,
    externalRef: string,
  ): Promise<ExternalWorkItem[]> {
    const { adapter, config } = this.assertAdapterAllowed(id, "read:items");
    const safeHttp = this.createGuardedHttpClient(adapter, config);
    return adapter.fetchExternalItems(
      {
        config,
        token: this.credentials.getToken(id),
        http: safeHttp,
      },
      externalRef,
    );
  }

  private createGuardedHttpClient(
    adapter: IntegrationAdapter,
    config: IntegrationUserConfig,
  ): IntegrationHttpClient {
    const customBase = config.options.baseUrl;
    return async (req) => {
      assertHostAllowed(req.url, adapter.allowedHosts, customBase);
      return this.httpClient(req);
    };
  }
}
