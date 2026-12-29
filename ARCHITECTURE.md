# Architecture

This document captures the architectural design, module boundaries, data-flow invariants, and key Architectural Decision Records (ADRs) for **Project Forge**.

## 1. Guiding Constraints

1. **Public Obsidian API only**: Project Forge strictly uses the documented `obsidian` TypeScript API (`Plugin`, `ItemView`, `PluginSettingTab`, `Vault`, `MetadataCache`, `FileManager.processFrontMatter`, etc.). No undocumented internal properties or monkey-patching.
2. **Cross-platform (`isDesktopOnly: false`)**: Core modules avoid Node.js-only runtime APIs (`fs`, `path`, `crypto`) so the plugin remains compatible with both Obsidian Desktop and Mobile.
3. **Incremental complexity**: Modules are introduced in the phase that needs them. Phase 0 establishes the plugin lifecycle, settings persistence, base view, foundational types, and pure utilities without speculative abstraction layers.
4. **Pure business logic separation**: Domain validation, date math, ID generation, dependency cycle detection, and settings normalization are implemented as pure TypeScript functions independent of Obsidian's runtime so they can be thoroughly unit-tested with Vitest.

## 2. Three-Tier Information Separation

Project Forge strictly separates three categories of state:

| Category                      | Storage Location                                                                          | Lifecycle & Ownership                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Plugin Configuration**   | `.obsidian/plugins/project-forge/data.json` via `Plugin.loadData()` / `Plugin.saveData()` | Owned by the plugin. Holds user preferences, vault scope filters, and YAML property mappings. Versioned with `settingsVersion`.                                                       |
| **2. Project Data**           | User's Markdown files (`.md`) inside the Obsidian vault                                   | Owned by the user. Single source of truth for projects, tasks, milestones, decisions, risks, and notes. Must remain human-readable and portable even if Project Forge is uninstalled. |
| **3. Cached / Derived State** | In-memory index (`ProjectIndexer`, introduced in Phase 1)                                 | Ephemeral and 100% reconstructable from Obsidian's `MetadataCache` and vault files. Never treated as authoritative; safe to discard and rebuild at any time.                          |

## 3. Target Modular Architecture

The codebase evolves progressively across phases into clearly separated layers:

```text
┌───────────────────────────────────────────────────────────────────┐
│                      Presentation Layer                           │
│  src/views/ (Obsidian ItemViews)  ·  src/components/ (UI widgets) │
│  src/settings/ (PluginSettingTab) ·  src/styles/ (Obsidian CSS)   │
└───────────────────────────────┬───────────────────────────────────┘
                                │ reads / dispatches actions
┌───────────────────────────────▼───────────────────────────────────┐
│                     Application / Core Layer                      │
│  src/core/ (ProjectService, TaskService, MilestoneService,        │
│             ProjectIndexer, EventBus)                             │
│  src/utils/ (pure dates, identifiers, validation, graph math)     │
└───────────────────────────────┬───────────────────────────────────┘
                                │ reads/writes via repository
┌───────────────────────────────▼───────────────────────────────────┐
│                    Storage & Integration Layer                    │
│  src/storage/ (FrontmatterRepository, MarkdownRepository)         │
│  src/integrations/ (ExternalLinkService, IntegrationAdapter)      │
└───────────────────────────────┬───────────────────────────────────┘
                                │ uses official Obsidian API
┌───────────────────────────────▼───────────────────────────────────┐
│                      Obsidian Runtime / Vault                     │
│  Vault · MetadataCache · FileManager.processFrontMatter · Files   │
└───────────────────────────────────────────────────────────────────┘
```

### Phase 0 Active Modules

- `src/main.ts` — Thin entry point managing lifecycle (`onload` / `onunload`), settings loading/saving, view registration, ribbon icon, and command palette commands.
- `src/models/types.ts` — Versioned domain and settings interfaces shared across layers.
- `src/settings/defaults.ts` — Default settings, deep normalization, and forward migration pipeline.
- `src/settings/SettingsTab.ts` — Native Obsidian settings UI.
- `src/views/ProjectForgeView.ts` — Initial workspace view (`ItemView`) using native Obsidian CSS variables.
- `src/utils/` — Pure, runtime-agnostic helpers (`identifiers.ts`, `dates.ts`, `validation.ts`).
- `src/styles/project-forge.css` — Theme-adaptive styles bundled by esbuild into `styles.css`.

## 4. Single Source of Truth & Anti-Circular-Update Strategy

Starting in Phase 1, Project Forge will synchronize UI views with Markdown files without duplicate databases or infinite update loops:

1. **Markdown → UI (Read Path)**:
   - Listen to Obsidian's `metadataCache.on("changed")`, `vault.on("rename")`, and `vault.on("delete")` events via `this.registerEvent(...)`.
   - Re-index only the affected file (debounced per file path) into the in-memory `ProjectIndexer`.
   - Emit a typed domain event on the internal `EventBus` so open views re-render reactively.
2. **UI → Markdown (Write Path)**:
   - UI actions call a core service (e.g., `ProjectService.updateProject`), which validates the mutation and delegates to `FrontmatterRepository` / `MarkdownRepository`.
   - YAML updates use `app.fileManager.processFrontMatter(file, ...)` so unrelated YAML keys, comments, and formatting are preserved by Obsidian.
   - Before writing, the repository performs a shallow equality check to skip no-op writes.
   - Obsidian then fires `metadataCache.on("changed")` once the file is persisted, which updates the in-memory index and all open views uniformly — ensuring UI state never diverges from disk.

## 5. Extensibility Design

Project Forge is designed for community extension without modifying core modules:

- **Configurable Property Mappings**: Users map canonical Project Forge fields (`status`, `priority`, `start_date`, etc.) to their existing vault frontmatter keys in settings. Every storage read/write resolves field names through `PropertyMapping`.
- **View Modularity**: Each visualization (Project Explorer, Dashboard, Gantt, Kanban, Calendar) is an independent Obsidian `ItemView` subscribing to the same core services and `EventBus`.
- **Storage Adapters (Phase 1+)**: Core services depend on TypeScript repository interfaces rather than calling `app.vault` directly, allowing clean unit testing and alternative Markdown storage strategies (e.g., task-per-file vs. Markdown task blocks).
- **Integration Adapters (Phase 8)**: External systems (GitHub, GitLab, Google Drive, SharePoint, Planner) implement a uniform `IntegrationAdapter` contract:
  - Strictly opt-in and independently toggleable.
  - Zero credentials stored in Markdown notes or synced vault files.
  - Explicit user consent before any network call.
  - Core plugin remains 100% operational with all integrations disabled.

## 6. Architectural Decision Records (ADRs)

### ADR-001: Native Obsidian DOM in Phase 0; Defer React Until Justified

- **Decision**: Phase 0 uses Obsidian's native DOM helpers (`createEl`, `createDiv`, `Setting`) with zero runtime npm dependencies. React will be evaluated and introduced only in later phases (e.g., Phase 3 Gantt / Phase 4 Kanban) if interactive state complexity justifies the bundle footprint.
- **Rationale**: Keeps `main.js` tiny (~few KB), guarantees instant plugin load times, and achieves 100% native Obsidian look-and-feel out of the box.

### ADR-002: Bundle `src/styles/project-forge.css` into Root `styles.css`

- **Decision**: Author CSS under `src/styles/` and bundle it via esbuild to `styles.css` at the plugin root.
- **Rationale**: Obsidian automatically loads `styles.css` from the plugin directory. Bundling via esbuild enables modular CSS `@import` files in future phases while producing a single minified `styles.css` for releases.

### ADR-003: Pure TypeScript Core + Obsidian API Mock for Unit Testing

- **Decision**: Use Vitest with a lightweight `tests/__mocks__/obsidian.ts` alias for unit tests, paired with a documented manual integration checklist against an isolated development vault.
- **Rationale**: The official `obsidian` npm package provides type definitions without a standalone Node runtime. Keeping domain logic pure allows fast, deterministic automated tests in CI while preserving real-vault verification for UI and file-system interactions.

### ADR-004: Web Crypto / Fallback Collision-Resistant Stable IDs

- **Decision**: Generate stable, human-scannable prefixed IDs (`pf-xxxxxxxx`, `pft-xxxxxxxx`, `pfm-xxxxxxxx`) decoupled from note titles and file paths.
- **Rationale**: Note renames and folder moves are frequent in Obsidian. Decoupled IDs prevent broken task/milestone relationships and work reliably offline across synced devices without central counters.

### ADR-005: Zero-Dependency Native DOM + SVG Gantt Engine (Phase 3)

- **Decision**: Implement a modular pure-TypeScript layout/CPM engine (`src/core/GanttEngine.ts`) paired with a native Obsidian DOM + SVG overlay view (`src/views/GanttView.ts`), rather than bundling a third-party Gantt library.
- **Alternatives Evaluated**:
  - `dhtmlx-gantt`: GPLv2 / commercial dual license — incompatible with Project Forge's MIT license.
  - `frappe-gantt`: Hardcoded light-theme styling that clashes with Obsidian themes, weak TypeScript types, no grouping rows or milestone diamonds, and inflexible drag hooks.
  - `gantt-task-react`: Unmaintained and requires bundling React + ReactDOM (~150+ KB).
  - `vis-timeline`: Heavy bundle (~300+ KB) and generic timeline model lacking native task progress bars and dependency arrows.
- **Rationale**: Zero runtime dependencies keeps `main.js` small, ensures MIT purity and supply-chain safety, adapts seamlessly to every Obsidian light/dark/community theme via CSS variables, works on Desktop and Mobile, and allows 100% deterministic unit testing of timeline geometry, drag/resize clamping, dependency conflicts, and Critical Path math.

### ADR-006: Optional External Integrations, Explicit Consent & Session-Only Credentials (Phase 8)

- **Decision**: Separate offline-first **External Links** (`src/integrations/ExternalLinkParser.ts`, `ExternalLinkService.ts`) stored as standard Markdown bullets under `## External Links` / `## Documents` from optional, live **Integration Adapters** (`src/integrations/IntegrationAdapter.ts`, `adapters.ts`) managed by `IntegrationRegistry` and `CredentialStore`.
- **Security & Privacy Invariants**:
  1. **Offline-first by default**: `externalIntegrationsEnabled` defaults to `false`; core features require zero network access or third-party accounts.
  2. **Four-layer execution gate**: No external HTTP request can run unless (a) global opt-in is enabled, (b) the specific adapter is independently enabled, (c) explicit user consent has been granted, and (d) the required permission (`read:metadata`, `read:items`, `create:links`) is active.
  3. **Zero credentials in Markdown or `data.json`**: Tokens are held exclusively in session memory inside `CredentialStore` (wiped on `onunload()`), URL validation rejects embedded `user:pass@` and dangerous schemes (`javascript:`, `data:`, `vbscript:`), and `normalizeSettings` strips secret-like keys from adapter options.
  4. **HTTPS + host allowlist enforcement**: Every adapter declares explicit HTTPS `allowedHosts`, enforced by `assertHostAllowed()` before calling Obsidian's cross-platform `requestUrl` API.

### ADR-007: Strictly Optional, Local-First Knowledge Automation (Phase 9)

- **Context:** Users benefit from meeting action-item extraction, proactive task suggestions, status summaries, and note relationship discovery, without sacrificing offline-first guarantees, privacy, or zero-dependency simplicity.
- **Decision:** Implement `KnowledgeAutomationEngine` (`src/automation/KnowledgeAutomationEngine.ts`) as a 100% pure, deterministic, local rule-based engine gated behind `settings.knowledgeAutomationEnabled` (default `false`) and granular per-feature toggles. All outputs are human-in-the-loop previews (1-click import/create/link/save) that never silently mutate notes and make zero network requests.
- **Consequences:** Core offline project management has zero runtime dependency on automation; users who opt in get instant, explainable, privacy-preserving intelligence across Desktop and Mobile.
