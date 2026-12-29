<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/banner-light.svg" />
    <img alt="Project Forge — Offline-first, Markdown-native project management for Obsidian" src="./assets/banner-dark.svg" width="100%" />
  </picture>
</p>

# Project Forge

**Project Forge** is an open-source, offline-first project management plugin for [Obsidian](https://obsidian.md/) that treats standard Markdown notes as first-class project resources.

## Product Vision

Project Forge bridges structured project management (projects, tasks, milestones, Gantt timelines, Kanban boards, calendars, risks, and portfolio views) with Obsidian's knowledge graph and local-first philosophy.

### Core Principles

- **Markdown-first**: Essential project data lives in standard Markdown files with YAML frontmatter — never locked inside a proprietary database.
- **Non-destructive**: Works with existing vaults, preserves existing YAML properties via `FileManager.processFrontMatter`, and never modifies unrelated notes or forces a fixed folder layout.
- **Generic & extensible**: Free of hardcoded methodologies, industries, or corporate schemas; customizable through property mappings, templates, and optional integrations.
- **Offline-first**: All core capabilities operate completely offline with zero telemetry.
- **Single source of truth**: UI edits update Markdown; direct Markdown edits update the UI reactively without duplicate databases.

## Current Capabilities (Phases 0–8)

### Project Management Core

- **New Project Wizard**: Create projects with name, description, optional category, status, priority, start/end dates, optional progress override, owner, tags, user-chosen vault folder (no enforced folder structure), and built-in or custom Markdown templates.
- **Project Editing & YAML Preservation**: Edit project metadata directly from Project Explorer or Project Dashboard while preserving all unrelated YAML properties and note content.
- **Automatic Recognition & Stable Identity**: Recognizes existing project notes matching your configured `type` value or `pf-*` ID without silently modifying legacy notes; prevents accidental duplicate projects.
- **Project Explorer (Sidebar View)**: Live search across names, descriptions, categories, owners, tags, and IDs; filter by status and priority; multi-field sorting; one-click open dashboard, Gantt chart, portfolio, open note, or edit; automatically refreshes on vault file changes, renames, and deletes.
- **Project Dashboard**: Displays project name, status/priority badges, dates, Project Progress Summary, inline interactive Tasks and Milestones lists, description, metadata (including category), related notes (outgoing wikilinks + incoming backlinks), external links, and preserved custom YAML properties.
- **Project Templates**: Built-in generic templates (_Standard project_, _Minimal project_, _Research & analysis_) plus custom vault template notes with placeholder interpolation.

### Tasks & Milestones

- **Task Management**: Create, edit, complete, reopen, delete, search, filter (project, status, priority, overdue-only), sort (due date, start date, priority, status, progress, title), group (status, priority, owner, project), and link tasks to notes (`[[wikilinks]]`).
- **Rich Task Metadata in Standard Markdown**: Stable IDs (`pft-*`), description, status (`todo`, `in-progress`, `blocked`, `done`, `cancelled`), priority, start/due/completion dates, progress (`0`–`100%`), owner, DAG-validated dependencies (cycles rejected), and linked notes stored as Dataview-compatible inline Markdown fields.
- **Milestone Management**: Create, edit, achieve/reopen, and delete milestones (`pfm-*`) with status (`planned`, `in-progress`, `achieved`, `missed`), planned vs. actual dates, deliverables, and linked notes under `## Milestones`.
- **Consistent Progress Policy**: Auto-calculates project progress as the mean effective progress across non-cancelled tasks while allowing explicit manual YAML `progress` override (with one-click switch back to auto mode).
- **Bidirectional Sync**: Direct edits in Markdown immediately update Project Dashboard, Portfolio, Tasks, Milestones, Gantt, Kanban, Calendar, and Knowledge views; UI operations update Markdown atomically via `Vault.process`.

### Interactive Gantt Chart

- **Timeline Visualization**: Daily, Weekly, and Monthly scales, continuous zoom (`50%`–`250%`), project start/end summary span, milestone diamond markers (`◆`), task progress fill bars, and a Today vertical indicator with one-click jump.
- **Direct Manipulation**: Drag task bars horizontally to shift start/due dates, drag left or right bar edges to resize duration (clamped so `start <= due`), click any bar or milestone to edit details, step task progress inline, or open linked `[[notes]]` directly.
- **Dependencies & Critical Path**: Renders orthogonal SVG dependency arrows, flags schedule overlaps/conflicts (`successor start < predecessor due`), rejects circular dependencies, and supports one-click **Critical Path** (zero-slack CPM) highlighting.
- **Grouping & Unscheduled Items**: Group rows by status, priority, or owner; schedule undated tasks onto the timeline with one click.

### Kanban & Calendar Views

- **Kanban Board**: Configurable columns (`Title | status | wipLimit`) with drag-and-drop cards, keyboard-accessible quick-move dropdown, priority stripes, due dates & overdue badges, WIP limit warnings, consistent filters, and quick task creation/editing.
- **Calendar View**: Monthly and Weekly calendar grids (Monday or Sunday week start) showing task deadlines, milestones, and project start/end events, with consistent filters, event-type toggles, and one-click task creation pre-filled for any date.
- **Single Source of Truth**: Moving a card in Kanban or editing a date in Calendar updates the underlying Markdown task/milestone and reflects immediately across all other views with zero duplicate records.

### Knowledge Management

- **Knowledge Hub (`KnowledgeView`)**: Unified workspace connecting projects with Related Notes, Meeting Notes, Research & Analysis Notes, Project Documentation, Decision Log, and a chronological Knowledge Timeline.
- **Non-Destructive Related Notes**: Associate any existing vault note via manual/search-based linking (`LinkNoteModal`), incoming backlinks, or automatic YAML metadata detection (`project_id` / `project`), complete with plain-text note previews and category filters — existing notes stay untouched unless you explicitly opt in.
- **Template-Free Meeting Notes**: Extracts meeting date, participants, decisions, action item counts, and related tasks from any meeting note format without enforcing a rigid template.
- **Decision Log**: Records project decisions (`pfd-*`), dates, context, related tasks, and linked notes directly under `## Decisions` in the project Markdown note.
- **Knowledge Timeline**: Chronological stream of meetings, research/analysis/doc notes, recorded decisions, achieved milestones, and completed tasks with event-type filters and one-click navigation.

### Portfolio Management

- **Portfolio Dashboard (`PortfolioView`)**: Multi-project overview with derived KPIs (Total, Active, Average Progress, At-Risk Projects, Overdue Tasks, Upcoming Milestones), clickable Status Workflow distribution, Category summary, and grouped project cards with one-click workflow transitions.
- **Portfolio Timeline / Portfolio Gantt**: Cross-project timeline with Week, Month, and Quarter scales, zoom (`50%`–`250%`), project progress bars (supporting both explicit frontmatter dates and task/milestone-inferred spans), overlaid milestone diamond markers, Today indicator, and an unscheduled projects drawer.
- **Progress Comparison & Alerts**: Side-by-side comparison of Effective Progress vs. Schedule Elapsed % with derived health badges (`On track`, `Behind schedule`, `At risk`, `Overdue`, `Completed`), plus a unified Alerts tab for Upcoming/Past-Due Milestones and Overdue Tasks with inline task completion.
- **Consistent Filtering, Grouping, Search & Saved Filters**: Filter consistently by status, category, priority, tag, owner, at-risk, overdue tasks, or upcoming milestones; group by status, category, priority, owner, or tag; search across all projects, tasks, milestones, and decisions; and persist named **Saved Filters**.
- **Custom Categories & Status Workflows**: Configure custom project categories (mapped via YAML `category`) and custom status workflows (`status | phase | nextStatuses`) in plugin settings.

### Advanced Project Management

- **Work Breakdown Structure (WBS) & Baselines**: Multi-level parent-child task hierarchy (`[parent:: pft-*]`) with automatic numbering (`1`, `1.1`, `1.2`), rolled-up progress/effort, cycle prevention, one-click schedule **Baseline** snapshot capture (`[bstart::]`, `[bdue::]`), and Gantt baseline comparison ghost bars with slippage variance (`+Nd`).
- **Risk Register, Issues & Change Log**: Markdown-persisted Risk Register (`## Risks`, `pfr-*`, probability × impact exposure scoring), Issue Tracking (`## Issues`, `pfi-*`), and Change Log (`## Change Log`, `pfc-*`) with native modals and CRUD.
- **Project Health, Workload & Custom Fields**: Multi-dimensional Health Score (Schedule, Risks, Issues, Workload), per-owner Workload Estimation (`[est::]`, `[actual::]`), and non-destructive Custom YAML Fields management.
- **Markdown Reports & Vault Export**: Live preview, clipboard copy, and one-click `.md` vault export for **Project Status Report**, **Milestone Report**, **Overdue Task Report**, **Risk Summary Report**, and **Project Completion Summary**.

### External Integrations

- **Generic External Link Manager**: Manage URLs, cloud folders, external documents, and external project references (`pfl-*`) stored directly as standard Markdown links under `## External Links` / `## Documents`, with offline provider/reference auto-detection and URL safety validation (`javascript:`, `data:`, and embedded credentials rejected).
- **Opt-In Integration Adapter Architecture**: Pluggable `IntegrationAdapter` & `IntegrationRegistry` supporting **GitHub**, **GitLab** (including self-hosted HTTPS), **Google Drive**, **Microsoft SharePoint**, **Microsoft Planner**, and **Microsoft Teams**.
- **Explicit Consent & Zero Stored Credentials**: Disabled by default (`externalIntegrationsEnabled: false`), with independent per-adapter toggles, explicit consent & granular permission scopes, HTTPS host allowlists, and session-only in-memory tokens (`CredentialStore`, wiped on unload — never written to Markdown or `data.json`).
- **Preview & Import**: Test connections, fetch external items/documents read-only, and import them into project tasks or external links with one click.

### Commands & Navigation

- **Ribbon icon** (`folder-kanban`): Opens the **Project Explorer** sidebar.
- **Command palette commands**:
  - `Project Forge: Open Project Explorer`
  - `Project Forge: Open Portfolio Dashboard`
  - `Project Forge: Open Portfolio Timeline`
  - `Project Forge: Open Project Control (WBS, Risks, Reports)`
  - `Project Forge: Open Project Reports`
  - `Project Forge: Open Project Dashboard`
  - `Project Forge: Open Gantt Chart`
  - `Project Forge: Open Kanban Board`
  - `Project Forge: Open Calendar`
  - `Project Forge: Open Knowledge Hub`
  - `Project Forge: Open External Links & Integrations`
  - `Project Forge: Open Tasks`
  - `Project Forge: Open Milestones`
  - `Project Forge: Create new project`
  - `Project Forge: Create new task`
  - `Project Forge: Create new milestone`
  - `Project Forge: Link note to project`
  - `Project Forge: Record project decision`
  - `Project Forge: Add project risk`
  - `Project Forge: Log project issue`
  - `Project Forge: Add external link to project`
  - `Project Forge: Open Project Forge overview`
  - `Project Forge: Rebuild project index`

### Persistent Settings (`data.json`)

- Vault scope (`managedFolders`, `excludedFolders`, optional `defaultProjectFolder`, `projectTypeValue`)
- Project templates (`defaultTemplateId`, optional `customTemplatePath`)
- Customizable status, priority, and category lists, custom status workflows, upcoming milestone horizon, and saved portfolio filters
- Optional external integration opt-in toggles, explicit consents, permissions, and non-secret options (never stores credentials)
- Validated, collision-free YAML frontmatter property mappings

## Example Project Note

```markdown
---
type: "project"
project_forge_id: "pf-7k3m9x2q"
project_name: "Website Redesign"
description: "Refresh brand identity and improve accessibility"
status: "active"
priority: "high"
start_date: 2027-01-10
end_date: 2027-06-30
progress: 25
owner: "Alex"
tags:
  - "project"
  - "web"
---

# Website Redesign

## Overview

Refresh brand identity and improve accessibility

## Tasks

- [x] Audit existing pages [id:: pft-a1b2c3d4] [priority:: medium] [completed:: 2027-01-18]
- [ ] Draft new navigation structure [id:: pft-e5f6g7h8] [status:: in-progress] [priority:: high] [start:: 2027-01-20] [due:: 2027-02-05] [progress:: 50] [owner:: Alex] [depends:: pft-a1b2c3d4] [[Navigation Spec]]

## Milestones

- [ ] Design sign-off [id:: pfm-9x8y7z6w] [planned:: 2027-02-15] [deliverables:: Wireframes; Style Guide] [[Design Review]]
```

## Installation (Development / Manual)

1. Either download the pre-built `project-forge-plugin` artifact from the latest **GitHub Actions** CI run (no local Node.js required), **or** build locally:

   ```bash
   npm install
   npm run build
   ```

2. Copy the built plugin files into an **isolated development vault** (never test unreleased builds on a production vault):

   ```text
   <dev-vault>/.obsidian/plugins/project-forge/
   ├── manifest.json
   ├── main.js
   └── styles.css
   ```

3. In Obsidian, open **Settings → Community plugins**, enable community plugins, and turn on **Project Forge**.

## Development

### Prerequisites

- Node.js 22+
- npm 10+

### Available Scripts

| Command                | Description                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `npm run dev`          | Start esbuild in watch mode (generates `main.js` with inline sourcemaps and `styles.css`). |
| `npm run build`        | Run TypeScript typecheck and generate minified production `main.js` and `styles.css`.      |
| `npm run typecheck`    | Run `tsc --noEmit` to verify strict TypeScript types.                                      |
| `npm run lint`         | Run ESLint across the repository.                                                          |
| `npm run lint:fix`     | Auto-fix lint issues where possible.                                                       |
| `npm run format`       | Format source files with Prettier.                                                         |
| `npm run format:check` | Verify Prettier formatting without modifying files.                                        |
| `npm test`             | Run the Vitest unit test suite once.                                                       |
| `npm run test:watch`   | Run Vitest in interactive watch mode.                                                      |

## Project Structure

```text
project-forge/
├── src/
│   ├── main.ts                      # Plugin lifecycle, vault watchers, commands, views
│   ├── core/
│   │   ├── EventBus.ts              # Typed pub/sub bus for reactive UI updates
│   │   ├── GanttEngine.ts           # Pure Gantt layout, drag/resize math, SVG routing, CPM
│   │   ├── KanbanCalendarEngine.ts  # Pure Kanban board & Monthly/Weekly calendar grid engine
│   │   ├── KnowledgeParser.ts       # Pure related notes, meeting extractor, decisions & timeline
│   │   ├── KnowledgeService.ts      # Non-destructive note linking, Decision Log CRUD, timeline
│   │   ├── MilestoneService.ts      # Milestone CRUD, planned/actual dates, deliverables
│   │   ├── PortfolioEngine.ts       # Pure multi-project KPIs, workflows, grouping & timeline engine
│   │   ├── ProjectIndexer.ts        # Ephemeral, reconstructable in-memory index
│   │   ├── ProjectParser.ts         # Pure YAML/Markdown parsing, filtering, and sorting
│   │   ├── ProjectService.ts        # Project CRUD, validation, duplicate protection
│   │   ├── TaskMilestoneParser.ts   # Pure task/milestone Markdown parser, DAG & progress math
│   │   ├── TaskService.ts           # Task CRUD, completion, filtering, sorting, grouping
│   │   ├── AdvancedPmEngine.ts      # Pure WBS tree, baselines, workload & health scoring
│   │   ├── AdvancedPmParser.ts      # Pure Risks, Issues & Change Log Markdown parser
│   │   ├── AdvancedPmService.ts     # Risks, Issues, Change Log, Baselines & Custom YAML CRUD
│   │   ├── ReportGenerator.ts       # Pure Markdown report generator (5 report types)
│   │   └── templates.ts             # Built-in & custom Markdown template renderer
│   ├── integrations/
│   │   ├── ExternalLinkParser.ts    # Pure Markdown external link parser, URL validator & detector
│   │   ├── ExternalLinkService.ts   # Offline-first External Link Manager CRUD
│   │   ├── CredentialStore.ts       # Session-only in-memory token store (wiped on unload)
│   │   ├── IntegrationAdapter.ts    # Pluggable adapter contract, consent gate & host allowlist
│   │   └── adapters.ts              # Opt-in GitHub, GitLab, Drive, SharePoint, Planner & Teams
│   ├── models/
│   │   └── types.ts                 # Versioned domain & settings TypeScript interfaces
│   ├── storage/
│   │   ├── FrontmatterRepository.ts # Safe Vault / MetadataCache / processFrontMatter adapter
│   │   └── MarkdownRepository.ts    # Atomic Vault.process & wikilink navigation adapter
│   ├── settings/
│   │   ├── defaults.ts              # Default config, normalization, settings migration
│   │   └── SettingsTab.ts           # Native Obsidian PluginSettingTab UI
│   ├── views/
│   │   ├── AdvancedPmView.ts        # Project Control Center (Health, WBS, Risks, Issues, Reports)
│   │   ├── CalendarView.ts          # Monthly & Weekly Calendar view
│   │   ├── ChangeLogModal.ts        # Record Change Log entry modal
│   │   ├── DecisionModal.ts         # Record / Edit Decision Log modal
│   │   ├── ExternalLinkModal.ts     # Create / Edit offline external link modal
│   │   ├── GanttView.ts             # Interactive Gantt Chart view (drag, resize, baselines, CPM)
│   │   ├── IntegrationsView.ts      # External Links Manager & Opt-In Integration Adapters view
│   │   ├── IssueModal.ts            # Create / Edit Issue modal
│   │   ├── KanbanView.ts            # Configurable drag-and-drop Kanban board
│   │   ├── KnowledgeView.ts         # Knowledge Hub (Related Notes, Meetings, Decisions, Timeline)
│   │   ├── LinkNoteModal.ts         # Non-destructive search-based note linker modal
│   │   ├── MilestoneListView.ts     # Interactive Milestone List view
│   │   ├── MilestoneModal.ts        # Create / Edit Milestone modal
│   │   ├── PortfolioView.ts         # Portfolio Dashboard, Timeline/Gantt, Comparison & Alerts
│   │   ├── ProjectDashboardView.ts  # Project dashboard with progress summary & inline lists
│   │   ├── ProjectExplorerView.ts   # Sidebar explorer (search, filter, sort, actions)
│   │   ├── ProjectForgeView.ts      # Backward-compatible overview hub
│   │   ├── ProjectModal.ts          # New Project Wizard & Edit Project modal
│   │   ├── RiskModal.ts             # Create / Edit Risk Register modal
│   │   ├── TaskListView.ts          # Interactive Task List view (filter, sort, group)
│   │   └── TaskModal.ts             # Create / Edit Task modal
│   ├── utils/
│   │   ├── dates.ts                 # Pure ISO-8601 date validation, comparison, and UTC math
│   │   ├── identifiers.ts           # Collision-resistant stable ID generators
│   │   └── validation.ts            # Pure validation for settings, paths, and metadata
│   └── styles/
│       └── project-forge.css        # Obsidian-variable-based stylesheet (bundled to styles.css)
├── tests/
│   ├── __mocks__/obsidian.ts        # Lightweight Obsidian API mock for unit tests
│   └── *.test.ts                    # Vitest unit tests
├── .github/workflows/ci.yml         # Automated lint, typecheck, test, build & artifact upload
├── ARCHITECTURE.md                  # System architecture & ADRs
├── DATA_MODEL.md                    # Versioned schema, storage design, and migration strategy
├── ROADMAP.md                       # Phased implementation roadmap (Phases 0–10)
├── CONTRIBUTING.md                  # Contribution workflow & manual integration test guide
├── CHANGELOG.md                     # Release history
├── manifest.json                    # Obsidian plugin manifest
├── versions.json                    # Obsidian version compatibility table
└── LICENSE                          # MIT License
```
