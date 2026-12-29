# Implementation Plan & Roadmap

Project Forge is developed progressively in vertical, testable phases. Each phase delivers working, documented, tested software while preserving backward compatibility.

> **Overall Progress:** Phases 0–9 merged on `main` (`PRs #1–#11`); **Phase 10 Release Readiness implemented on `feat/phase-10-release-readiness`** (Obsidian Community Plugins directory submission intentionally deferred until requested).

## Phase Overview

| Phase        | Focus                                                        | Status                                        | Reference                         |
| ------------ | ------------------------------------------------------------ | --------------------------------------------- | --------------------------------- |
| **Phase 0**  | Foundation & Development Environment                         | **Completed**                                 | `main` (`v0.1.0`)                 |
| **Phase 1**  | Project Management Core                                      | **Completed**                                 | Merged (`PR #1`)                  |
| **Phase 2**  | Tasks & Milestones                                           | **Completed**                                 | Merged (`PR #2`)                  |
| **Phase 3**  | Interactive Gantt Chart                                      | **Completed**                                 | Merged (`PR #3`)                  |
| **Phase 4**  | Kanban & Calendar Views                                      | **Completed**                                 | Merged (`PR #4`)                  |
| **Phase 5**  | Knowledge Management                                         | **Completed**                                 | Merged (`PR #5`)                  |
| **Phase 6**  | Portfolio Management                                         | **Completed**                                 | Merged (`PR #6`)                  |
| **Phase 7**  | Advanced Project Management (WBS, Baselines, Risks, Reports) | **Completed**                                 | Merged (`PR #7`)                  |
| **Phase 8**  | External Integrations (Link Manager & Adapter Architecture)  | **Completed**                                 | Merged (`PR #8`)                  |
| **Phase 9**  | Optional Knowledge Automation                                | **Completed**                                 | Merged (`PR #11`)                 |
| **Phase 10** | Public Release Readiness (Community Submission Deferred)     | **Ready** (`feat/phase-10-release-readiness`) | Pending submission when requested |

---

## Completed Phases

### Phase 0: Foundation & Development Environment — Completed (`main`)

- [x] Repository setup with strict TypeScript, esbuild (dev & production), ESLint, Prettier, Vitest, and GitHub Actions CI.
- [x] Official Obsidian manifest (`manifest.json`), `versions.json`, and `version-bump.mjs`.
- [x] Plugin entry point (`ProjectForgePlugin`) with ribbon icon, command palette commands, and persistent versioned settings (`data.json`).
- [x] Initial `ProjectForgeView` styled with native Obsidian CSS variables (light/dark theme and keyboard accessible).
- [x] Foundational domain types, pure utilities (`identifiers.ts`, `dates.ts`, `validation.ts`), and unit tests.
- [x] Core documentation (`README.md`, `ARCHITECTURE.md`, `DATA_MODEL.md`, `ROADMAP.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `LICENSE`).

### Phase 1: Project Management Core — Completed (`PR #1`)

- [x] `FrontmatterRepository` (using `FileManager.processFrontMatter` to preserve existing YAML) & ephemeral `ProjectIndexer` + `EventBus`.
- [x] New Project Wizard & Edit Project modal (`ProjectModal`) supporting free-choice vault folders and built-in/custom Markdown templates.
- [x] Project Explorer sidebar view (`ProjectExplorerView`) with live search, status/priority filtering, multi-field sorting, and quick actions.
- [x] Project Dashboard view (`ProjectDashboardView`) displaying metadata, dates, progress bar, description, related notes (outgoing links + backlinks), and preserved custom YAML properties.
- [x] Duplicate project protection and reactive updates on vault file changes, renames, and deletes.

### Phase 2: Tasks & Milestones — Completed (`PR #2`)

- [x] `MarkdownRepository` using atomic `Vault.process` and native `Workspace.openLinkText` wikilink navigation.
- [x] `TaskService` and `MilestoneService` with stable IDs (`pft-*`, `pfm-*`) persisted as Dataview-compatible Markdown checklist items.
- [x] Create, edit, complete, delete (with dangling dependency cleanup), filter, sort, and group tasks; link tasks to notes.
- [x] Milestone tracking (planned vs. actual dates, status transitions, deliverables, linked notes).
- [x] Consistent progress calculation policy (auto task-average with manual YAML `progress` override) and DAG dependency cycle prevention.
- [x] Dedicated `TaskListView`, `MilestoneListView`, `TaskModal`, `MilestoneModal`, and upgraded `ProjectDashboardView`.
- [x] Bidirectional Markdown ↔ UI synchronization via `vault.on("modify")`.

### Phase 3: Interactive Gantt Chart — Completed (`PR #3`)

- [x] Evaluated third-party Gantt libraries (`dhtmlx-gantt`, `frappe-gantt`, `gantt-task-react`, `vis-timeline`) and documented zero-dependency native DOM + SVG decision (`ADR-005`).
- [x] Pure UTC calendar date arithmetic (`diffIsoDays`, `addIsoDays`, `getIsoWeekNumber`) and `GanttEngine` layout/schedule calculator.
- [x] Daily / weekly / monthly scales, zoom (`50%`–`250%`), project start/end span bar, Today indicator with jump button, milestone diamonds, task progress fills, and grouping (`status`, `priority`, `owner`).
- [x] Interactive pointer drag-to-reschedule and edge resize-to-change-duration persisting directly to Markdown (rejecting/clamping invalid inverted dates).
- [x] SVG dependency arrows, schedule conflict highlighting, Critical Path (CPM) calculation & highlight toggle, inline progress stepping, linked-note navigation, and unscheduled items drawer.
- [x] GitHub Actions CI artifact upload (`project-forge-plugin` with `manifest.json`, `main.js`, `styles.css`) for installation without local Node.js.

### Phase 4: Kanban & Calendar Views — Completed (`PR #4`)

- [x] Pure `KanbanCalendarEngine` guaranteeing zero duplicate task records and consistent filtering across Task List, Kanban, and Calendar.
- [x] Configurable Kanban columns (`Title | status | wipLimit`) persisted in plugin settings, with WIP limit indicators, HTML5 drag-and-drop cards, keyboard-accessible move selector, priority indicators, due dates, and quick editing.
- [x] Interactive Monthly & Weekly Calendar views (configurable Monday/Sunday week start) displaying task deadlines, milestones, and project start/end events, with quick task creation pre-filled for any day.
- [x] Shared single-source-of-truth Markdown persistence synchronizing immediately across all views.

### Phase 5: Knowledge Management — Completed (`PR #5`)

- [x] Non-destructive `KnowledgeService` & `KnowledgeParser` associating existing vault notes via manual/search linking (`LinkNoteModal`), backlinks, and automatic metadata detection (`project_id` / `project`) without modifying target notes unless explicitly opted in.
- [x] Plain-text note previews and category filtering (`general`, `meeting`, `research`, `analysis`, `documentation`).
- [x] Template-free Meeting Notes extractor (date, participants, decisions, action items, related tasks).
- [x] Markdown-persisted Decision Log (`## Decisions`, stable `pfd-*` IDs) with `DecisionModal` CRUD.
- [x] Chronological Knowledge Timeline in `KnowledgeView` aggregating meetings, research/analysis/docs, decisions, achieved milestones, and completed tasks.

### Phase 6: Portfolio Management — Completed (`PR #6`)

- [x] Pure `PortfolioEngine` (`src/core/PortfolioEngine.ts`) computing consistent derived KPIs, schedule health, status workflow phase aggregation, category distribution, upcoming milestones, overdue tasks, portfolio-wide search, and multi-project Portfolio Timeline / Gantt layouts.
- [x] `PortfolioView` (`src/views/PortfolioView.ts`) featuring Overview Dashboard, Portfolio Timeline / Gantt (Week/Month/Quarter scales, zoom, inline milestone pins, Today marker, unscheduled drawer), Progress Comparison table (effective progress vs. schedule elapsed), and Alerts tab (upcoming milestones & overdue tasks with inline task completion).
- [x] Custom project categories (configurable YAML `category` property mapping + optional preset categories), custom status workflows (`status | phase | nextStatuses`) with one-click workflow transitions, portfolio-level search across projects/tasks/milestones/decisions, and persistent Saved Portfolio Filters.

### Phase 7: Advanced Project Management — Completed (`PR #7`)

- [x] Work Breakdown Structure (WBS) & multi-level task hierarchy (`[parent:: pft-*]`) with cycle prevention, automatic numbering (`1`, `1.1`, `1.2`), and rolled-up progress and effort hours.
- [x] Schedule Baseline capture (`[bstart:: ...]`, `[bdue:: ...]`), baseline variance tracking, and baseline comparison ghost bars integrated into `GanttEngine` and `GanttView`.
- [x] Markdown-first Risk Register (`## Risks`, `pfr-*`, probability × impact exposure scoring), Issue Tracking (`## Issues`, `pfi-*`), and Change Log (`## Change Log`, `pfc-*`) with native modals and CRUD.
- [x] Multi-dimensional Project Health Indicators (Schedule, Risks, Issues, Workload), Workload Estimation (`[est::]`, `[actual::]`, per-owner breakdown), and non-destructive Custom YAML Fields editor.
- [x] Pure Markdown Report Generator & Vault Exporter (`ReportGenerator.ts`) supporting Project Status Report, Milestone Report, Overdue Task Report, Risk Summary, and Project Completion Summary.

### Phase 8: External Integrations — Completed (`PR #8`)

- [x] Offline-first Generic External Link Manager (`ExternalLinkParser`, `ExternalLinkService`, `ExternalLinkModal`) persisting URLs, cloud folders, external documents, and external project references (`pfl-*`) under `## External Links` / `## Documents` with URL safety checks and offline provider auto-detection.
- [x] Pluggable `IntegrationAdapter` & `IntegrationRegistry` architecture with built-in opt-in connectors for **GitHub**, **GitLab**, **Google Drive**, **Microsoft SharePoint**, **Microsoft Planner**, and **Microsoft Teams**.
- [x] Four-layer explicit opt-in consent & permission gating, HTTPS + host allowlist enforcement, session-only in-memory `CredentialStore` (zero credentials in Markdown or `data.json`, wiped on unload), and `IntegrationsView` with 1-click preview/import into project tasks or external links.

### Phase 9: Optional Knowledge Automation — Completed (`PR #11`)

- [x] Strictly optional, opt-in `KnowledgeAutomationEngine` & `KnowledgeAutomationService` (`knowledgeAutomationEnabled: false` by default, granular per-feature toggles, 100% local & offline-first with zero network calls or silent note mutations).
- [x] Meeting action-item extraction from linked meeting notes with owner, due date, and category inference (`task`, `lab`, `analysis`), deduplication against existing tasks, and 1-click import.
- [x] Deterministic rule-based task suggestions from open high risks, critical issues, overdue/unreported lab tests, urgent milestones, and unchecked note checklists.
- [x] Automated Markdown status summary generator with KPI snapshot, configurable recency window, clipboard copy, and 1-click save to `<project>/documentation/`.
- [x] Local relationship suggestions scoring unlinked vault notes by shared tags, keywords, 2-hop wikilinks, and folder proximity with 1-click linking.
- [x] `AutomationView` with opt-in gate, `Open Knowledge Automation` and `Generate project status summary` commands, Dashboard/Overview shortcuts, and `ADR-007`.

---

## Release Readiness

### Phase 10: Public Release Readiness (`feat/phase-10-release-readiness`)

- [x] Complete user & configuration guide (`docs/USER_GUIDE.md`) and 3-project example demo vault (`examples/demo-vault/Projects/`).
- [x] Large-vault performance benchmarks (200 projects / 2,000 tasks / 400 milestones) and automated security, zero-dependency, and mobile-compatibility static audit (`tests/performance-and-audit.test.ts`, `SECURITY.md`).
- [x] GitHub Actions tag-based release automation (`.github/workflows/release.yml`) and community issue/PR templates (`.github/ISSUE_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE.md`).
- [ ] Submission to the official Obsidian Community Plugins directory _(deferred until explicitly requested)_.
