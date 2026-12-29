/**
 * Optional host-backed secret storage interface for future OS keychain /
 * native Obsidian secret storage integrations.
 */
export interface SecretStorageBackend {
  getSecret(key: string): string | null;
  setSecret(key: string, value: string): void;
  deleteSecret(key: string): void;
}

/**
 * Session-scoped in-memory credential store for opt-in external integrations.
 *
 * Security invariants:
 * - Credentials are NEVER written to Markdown notes.
 * - Credentials are NEVER serialized into `data.json` settings.
 * - Credentials are NEVER hardcoded.
 * - Calling `clearAll()` on plugin unload wipes all session tokens from memory.
 */
export class CredentialStore {
  private readonly sessionTokens = new Map<string, string>();
  private readonly backend: SecretStorageBackend | null;

  constructor(backend: SecretStorageBackend | null = null) {
    this.backend = backend;
  }

  setToken(providerId: string, rawToken: string): void {
    const key = this.normalizeKey(providerId);
    const trimmed = rawToken.trim();
    if (!trimmed) {
      this.clearToken(providerId);
      return;
    }
    this.sessionTokens.set(key, trimmed);
    if (this.backend) {
      this.backend.setSecret(key, trimmed);
    }
  }

  getToken(providerId: string): string | null {
    const key = this.normalizeKey(providerId);
    const inMemory = this.sessionTokens.get(key);
    if (inMemory) {
      return inMemory;
    }
    if (this.backend) {
      return this.backend.getSecret(key);
    }
    return null;
  }

  hasToken(providerId: string): boolean {
    const token = this.getToken(providerId);
    return token !== null && token.length > 0;
  }

  clearToken(providerId: string): void {
    const key = this.normalizeKey(providerId);
    this.sessionTokens.delete(key);
    if (this.backend) {
      this.backend.deleteSecret(key);
    }
  }

  clearAll(): void {
    this.sessionTokens.clear();
  }

  private normalizeKey(providerId: string): string {
    return `project-forge:${providerId.trim().toLowerCase()}`;
  }
}
