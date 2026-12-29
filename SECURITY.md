# Security Policy

## Architectural Security Guarantees

Project Forge is designed from the ground up for privacy and local-first security:

- **Offline-First & Zero Telemetry:** No analytics, crash reporters, or background network requests ever run.
- **Zero Runtime Dependencies:** The production bundle (`main.js`) contains zero third-party runtime npm packages, eliminating supply-chain attack surface.
- **Session-Only Credentials:** Optional external integration tokens live exclusively in an in-memory `CredentialStore` and are wiped on plugin unload (`onunload()`). Credentials are never written to Markdown files or `data.json`, and `normalizeSettings` actively strips secret-like keys.
- **Strict Opt-In Network Access:** External integration adapters are disabled by default and require explicit master toggle, per-adapter enable, explicit consent, HTTPS + host allowlisting, and Obsidian's `requestUrl` API.
- **Safe DOM & Markdown Handling:** Project Forge uses Obsidian's native DOM builders (`createEl`, `createDiv`, `setText`) and `FileManager.processFrontMatter` / `Vault.process` with zero `innerHTML` or `eval` usage.

## Reporting a Vulnerability

If you discover a security vulnerability, please open a private security advisory on GitHub (Security → Advisories → Report a vulnerability) rather than a public issue. Include reproduction steps and affected versions so we can address it promptly.
