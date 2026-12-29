# Changelog

All notable changes to **Project Forge** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added (Phase 10: Public Release Readiness)

- Added comprehensive user and configuration guide (`docs/USER_GUIDE.md`) covering installation without Node.js, the 3-project demo vault (`examples/demo-vault/Projects/`), folder structure, all views, templates, YAML mappings, and privacy guarantees.
- Added automated GitHub Release workflow (`.github/workflows/release.yml`) triggered on semver tags, packaging `manifest.json`, `main.js`, `styles.css`, and a ready-to-extract `.zip` archive.
- Added community governance files: `SECURITY.md`, `.github/PULL_REQUEST_TEMPLATE.md`, and `.github/ISSUE_TEMPLATE/` (`bug_report.md`, `feature_request.md`).
- Added large-vault performance benchmarks (200 projects / 2,000 tasks / 400 milestones) and static security, zero-dependency, manifest, and mobile-compatibility audit tests (`tests/performance-and-audit.test.ts`).

### Added (Phase 9: Optional Knowledge Automation)

- Implemented strictly optional, opt-in, 100% local `KnowledgeAutomationEngine` (`src/automation/KnowledgeAutomationEngine.ts`) and `KnowledgeAutomationService` (`src/automation/KnowledgeAutomationService.ts`), disabled by default (`knowledgeAutomationEnabled: false`) with granular per-feature toggles and zero dependency for core offline features.
- Added **Meeting Action-Item Extraction** scanning linked meeting notes for unchecked items, inferring owners, due dates, and task categories (`task`, `lab`, `analysis`), deduplicating against tracked tasks, and supporting 1-click import into project tasks.
- Added **Rule-Based Task Suggestions** analyzing open high/critical issues, high-exposure risks, overdue/unreported lab tests, urgent milestones, and unchecked note checklists with explainable confidence scores and 1-click task creation.
- Added **Automated Status Summaries** generating executive-ready Markdown digests with KPI metrics, configurable recency window (`automationSummaryWindowDays`), clipboard copy, and 1-click export to `<project>/documentation/`.
- Added **Relationship Suggestions** ranking unlinked vault notes by shared tags, keywords, 2-hop wikilinks, and folder proximity for 1-click non-destructive linking.
- Implemented `AutomationView` (`Knowledge Automation`), registered `Open Knowledge Automation` and `Generate project status summary` commands, added Knowledge Automation settings, Dashboard/Overview shortcuts, and `ADR-007` in `ARCHITECTURE.md`.

### Added (Phase 8: External Integrations)

- Implemented offline-first External Link Manager (`ExternalLinkParser`, `ExternalLinkService`, `ExternalLinkModal`) storing URLs, cloud folders, external documents, and external project references (`pfl-*`) as standard Markdown bullets under `## External Links` / `## Documents`, with strict URL safety validation and automatic offline provider/reference detection.
- Designed and implemented the pluggable, strictly opt-in `IntegrationAdapter` & `IntegrationRegistry` architecture (`src/integrations/IntegrationAdapter.ts`) with built-in adapters (`src/integrations/adapters.ts`) for **GitHub**, **GitLab** (including self-hosted HTTPS instances), **Google Drive**, **Microsoft SharePoint**, **Microsoft Planner**, and **Microsoft Teams**.
- Added `CredentialStore` (`src/integrations/CredentialStore.ts`) keeping access tokens exclusively in session memory (wiped on `onunload()`), secret-key stripping in `normalizeSettings`, 4-layer explicit opt-in consent & permission checks, and HTTPS host allowlisting via Obsidian's cross-platform `requestUrl` API.
- Implemented `IntegrationsView` (`External Links & Integrations`) with offline link filtering/CRUD, per-adapter consent/permission/token controls, live connection testing, and 1-click item preview/import into project tasks or external links.
- Added `Open External Links & Integrations` and `Add external link to project` commands, External Links card on Project Dashboard, External Integrations settings section, and `ADR-006` in `ARCHITECTURE.md`.

### Added (Phase 7: Advanced Project Management)

- Extended task inline Markdown metadata with WBS hierarchy (`[parent:: pft-*]`), workload estimation (`[est::]`, `[actual::]`), and schedule baselines (`[bstart::]`, `[bdue::]`) with parent-cycle validation.
- Upgraded `GanttEngine` and `GanttView` with baseline comparison ghost bars, schedule variance tracking, a `Baselines` toggle, and one-click `Set baseline` snapshot capture.
- Implemented pure `AdvancedPmParser`, `AdvancedPmEngine`, `ReportGenerator`, and `AdvancedPmService` for Markdown-first Risk Register (`## Risks`, `pfr-*`), Issue Tracking (`## Issues`, `pfi-*`), Change Log (`## Change Log`, `pfc-*`), WBS tree rollup, workload estimation, multi-dimensional project health scoring, non-destructive custom YAML field editing, and 5 Markdown report exports (`status`, `milestones`, `overdue`, `risks`, `completion`).
- Implemented `AdvancedPmView` (`Project Control`) plus `RiskModal`, `IssueModal`, and `ChangeLogModal`, and registered `Open Project Control`, `Open Project Reports`, `Add project risk`, and `Log project issue` commands.

### Added (Phase 6: Portfolio Management)

- Added configurable `category` property mapping (`PropertyMapping.category`), optional custom project categories (`availableCategories`), custom status workflows (`statusWorkflow` with semantic phases and allowed transitions), upcoming milestones horizon (`portfolioUpcomingWindowDays`), and persistent `savedPortfolioFilters` in plugin settings.
- Implemented pure `PortfolioEngine` (`src/core/PortfolioEngine.ts`) for derived portfolio KPIs, status workflow & category breakdowns, consistent filtering/grouping, portfolio-level search across projects/tasks/milestones/decisions, progress vs. schedule comparison, upcoming milestones & overdue task aggregation, and multi-project Portfolio Timeline / Gantt layout (`week`, `month`, `quarter` scales).
- Implemented `PortfolioView` (`src/views/PortfolioView.ts`) with Overview Dashboard, Portfolio Timeline / Gantt, Progress Comparison table, Alerts tab (upcoming milestones & overdue tasks with inline task completion), one-click workflow transitions, and native Saved Filter modal.
- Added `Open Portfolio Dashboard` and `Open Portfolio Timeline` commands, Project Modal category field, and quick navigation shortcuts across Explorer, Dashboard, and Overview views.

### Added (Phase 5: Knowledge Management)

- Implemented pure `KnowledgeParser` (`src/core/KnowledgeParser.ts`) for non-destructive related note link parsing, metadata detection (`project_id` / `project`), category classification, plain-text note previews, flexible template-free meeting note extraction, Decision Log CRUD (`pfd-*`), and chronological Knowledge Timeline aggregation.
- Implemented `KnowledgeService` (`src/core/KnowledgeService.ts`) with search-based note linking (leaving target notes untouched unless explicitly opted in), backlink/metadata discovery, Decision Log persistence under `## Decisions`, and timeline queries.
- Implemented `KnowledgeView` (`src/views/KnowledgeView.ts`), `LinkNoteModal` (`src/views/LinkNoteModal.ts`), and `DecisionModal` (`src/views/DecisionModal.ts`).
- Extended `ProjectIndexer` to index Decision Log entries and `FrontmatterRepository` with native `MetadataCache.getFirstLinkpathDest` link resolution.
- Added `Open Knowledge Hub`, `Link note to project`, and `Record project decision` commands plus Dashboard and Overview shortcuts.

### Added (Phase 4: Kanban and Calendar)

- Implemented pure `KanbanCalendarEngine` (`src/core/KanbanCalendarEngine.ts`) sharing `filterAndSortTasks` and `filterAndSortMilestones` for consistent filtering and guaranteed duplicate-free task placement.
- Added configurable Kanban columns (`Title | status | wipLimit`) and calendar week-start settings (`monday` / `sunday`) with defensive normalization and deduplication.
- Implemented interactive `KanbanView` (`src/views/KanbanView.ts`) with HTML5 drag-and-drop cards, keyboard-accessible status move selector, WIP limit highlights, priority stripes, due dates, and quick create/edit.
- Implemented interactive `CalendarView` (`src/views/CalendarView.ts`) with Monthly and Weekly grids, task deadlines, milestone markers, project start/end events, event-type filters, and one-click task creation pre-filled per day.
- Added `Open Kanban Board` and `Open Calendar` commands and quick navigation buttons in Dashboard and Overview.

### Added (Phase 3: Interactive Gantt Chart)

- Evaluated third-party Gantt libraries and documented zero-dependency native DOM + SVG decision in `ARCHITECTURE.md` (ADR-005).
- Added pure UTC calendar date arithmetic helpers (`diffIsoDays`, `addIsoDays`, `getIsoDayOfWeek`, `getIsoWeekNumber`) in `src/utils/dates.ts`.
- Implemented `GanttEngine` (`src/core/GanttEngine.ts`) for daily/weekly/monthly timeline ticks, zoom scaling, task grouping, SVG orthogonal dependency connector routing, dependency schedule conflict detection, drag/resize date clamping, and Critical Path (CPM) calculation.
- Implemented interactive `GanttView` (`src/views/GanttView.ts`) supporting drag-to-reschedule, edge resize-to-change-duration, inline progress stepping, milestone diamond markers, Today jump indicator, Critical Path highlighting, linked-note navigation, and an unscheduled items drawer.
- Added `Open Gantt Chart` command and quick navigation buttons from Project Explorer, Project Dashboard, and Project Forge overview.
- Updated GitHub Actions CI to upload ready-to-install `project-forge-plugin` artifacts (`manifest.json`, `main.js`, `styles.css`).

### Added (Phase 2: Tasks and Milestones)

- Implemented `MarkdownRepository` using Obsidian's atomic `Vault.process` and native `Workspace.openLinkText` APIs.
- Implemented `TaskMilestoneParser` for bidirectional Markdown checklist parsing/serialization (`[id:: pft-*]`, `[id:: pfm-*]`), non-destructive in-place upsert/delete, dangling dependency cleanup, DAG cycle validation, filtering, sorting, grouping, and consistent progress calculation policy.
- Implemented `TaskService` and `MilestoneService` with full CRUD, completion/status toggles, manual vs. automatic project progress summary, and linked-note navigation.
- Implemented `TaskListView`, `MilestoneListView`, `TaskModal`, and `MilestoneModal`.
- Upgraded `ProjectDashboardView` with interactive Project Progress Summary (including manual override toggle) and inline interactive Tasks and Milestones lists.
- Added `vault.on("modify")` reactive indexing so direct Markdown body edits update all open views immediately.

### Added (Phase 1: Project Management Core)

- Implemented `FrontmatterRepository` using Obsidian's `FileManager.processFrontMatter` to update project metadata while preserving unrelated YAML properties and note content.
- Implemented `EventBus`, `ProjectParser`, `ProjectIndexer`, and `ProjectService` with validation, duplicate project protection, and reactive vault/metadataCache indexing.
- Added built-in project templates (`standard`, `minimal`, `research`) and optional custom vault template note support with placeholder interpolation.
- Implemented New Project Wizard & Edit Project modal (`ProjectModal`) supporting free-choice vault locations without enforcing a fixed folder structure.
- Implemented `ProjectExplorerView` sidebar with live search, status/priority filters, multi-field sorting, and quick actions to open notes, dashboards, or edit metadata.
- Implemented `ProjectDashboardView` displaying metadata, dates, progress bar, description, tasks summary, milestones summary, related notes (outgoing links + backlinks), and preserved custom YAML properties.
- Extended plugin settings with default project folder and template configuration.

## [0.1.0] - 2026-12-27

### Added (Phase 0: Foundation & Development Environment)

- Initialized Obsidian plugin repository with TypeScript, esbuild, ESLint, Prettier, and Vitest.
- Added plugin manifest (`manifest.json`), `versions.json`, and `version-bump.mjs`.
- Implemented `ProjectForgePlugin` entry point with ribbon icon and command palette commands (`Open Project Forge`, `Open Project Forge in sidebar`).
- Added versioned settings persistence (`data.json`) with configurable vault scope, default statuses/priorities, and YAML property mappings.
- Implemented native `ProjectForgeSettingTab` settings interface.
- Created initial `ProjectForgeView` workspace leaf styled with Obsidian CSS variables for light and dark theme compatibility.
- Added pure utility modules for stable ID generation, ISO 8601 date validation/comparison, and settings/metadata validation.
- Added Vitest unit test suite with typed Obsidian API mocks.
- Added GitHub Actions CI workflow for formatting, linting, typechecking, testing, and production builds.
- Added foundational documentation (`README.md`, `ARCHITECTURE.md`, `DATA_MODEL.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `LICENSE`).
