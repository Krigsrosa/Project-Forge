# Contributing to Project Forge

Thank you for your interest in contributing to **Project Forge**!

## Development Setup

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/Krigsrosa/Project-Forge.git
   cd Project-Forge
   npm install
   ```

2. Run the full local verification suite:

   ```bash
   npm run format:check
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```

3. For active development with automatic rebuilds:

   ```bash
   npm run dev
   ```

## Coding Standards

- **Strict TypeScript**: Avoid `any`; prefer explicit interfaces and discriminated unions.
- **Public Obsidian API only**: Never rely on undocumented or internal Obsidian APIs.
- **Cross-platform**: Do not import Node.js-only runtime modules (`fs`, `path`, `os`, `crypto`) inside `src/`. Keep the plugin compatible with both Obsidian Desktop and Mobile.
- **Obsidian Native Styling**: Use Obsidian CSS variables (`--background-primary`, `--text-normal`, `--interactive-accent`, etc.) instead of hardcoded colors. Scope all classes with `.project-forge-`.
- **Non-destructive by default**: Never modify user Markdown files unless explicitly triggered by a user action, and always preserve unrelated YAML properties.
- **Pure business logic**: Extract domain rules into pure TypeScript functions under `src/utils/` or `src/core/` with comprehensive Vitest unit tests.

## Running Automated Tests

```bash
# Run all unit tests once
npm test

# Watch mode during development
npm run test:watch
```

## Manual Integration Testing in Obsidian

Always test against an **isolated development vault** — never run unreleased builds against a production vault.

### Setup an Isolated Dev Vault

1. Create an empty folder outside the repository (e.g., `~/obsidian-dev-vault`) and open it as a new vault in Obsidian.
2. Add a few unrelated sample Markdown notes (with custom YAML properties) to verify non-destructive behavior.
3. Build Project Forge (`npm run build`) and copy `manifest.json`, `main.js`, and `styles.css` into `<dev-vault>/.obsidian/plugins/project-forge/` (or symlink the plugin directory during `npm run dev`).
4. Enable **Community plugins** and activate **Project Forge**.

### Phase 0 Verification Checklist

- [ ] **Clean load**: Plugin enables without console errors in Obsidian Developer Tools (`Ctrl+Shift+I` / `Cmd+Opt+I`).
- [ ] **Ribbon icon**: Clicking the Project Forge ribbon icon opens and focuses the Project Forge view; clicking it again reveals the existing view rather than duplicating tabs.
- [ ] **Command palette**: Running `Project Forge: Open Project Forge` opens/focuses the view in a tab; running `Project Forge: Open Project Forge in sidebar` reveals or opens the view in the right sidebar.
- [ ] **Settings persistence**: Modify managed folders, default status, and a property mapping key in Settings → Project Forge; restart Obsidian (or reload the vault) and confirm all settings remain intact.
- [ ] **Theme compatibility**: Toggle between Obsidian Light and Dark themes (and a community theme if installed) and confirm readable contrast and clean spacing.
- [ ] **Keyboard accessibility**: Tab through controls in the Project Forge view and settings tab; confirm visible focus outlines and Enter/Space activation.
- [ ] **Non-destructive guarantee**: Inspect the sample unrelated Markdown notes in the dev vault and verify none were created, altered, or touched.

### Phase 1 Verification Checklist

- [ ] **New Project Wizard**: Run `Project Forge: Create new project`, pick a custom folder and template, and verify the Markdown file is created with valid YAML frontmatter and a stable `pf-*` ID.
- [ ] **Duplicate prevention**: Attempt to create a second project with the same name in the same folder and verify an inline error prevents overwriting or duplicating.
- [ ] **Existing note recognition**: Add `type: project` and a custom YAML field (e.g., `budget: 5000`) to an existing Markdown note; confirm it appears in **Project Explorer** without altering the note.
- [ ] **YAML preservation on edit**: Edit that project via the Edit modal and verify `budget: 5000` and all note body content remain untouched.
- [ ] **Reactive Explorer updates**: Edit YAML directly in Markdown, rename the file, or delete it and verify **Project Explorer** and **Project Dashboard** update automatically.
- [ ] **Dashboard summaries & links**: Add Markdown checkboxes (`- [ ]`, `- [x]`), `## Milestones` items, and `[[wikilinks]]` to a project note and confirm the Dashboard shows accurate counts and clickable related notes.

### Phase 2 Verification Checklist

- [ ] **Create & edit tasks**: Add tasks via `Project Forge: Create new task` or Project Dashboard with dates, priority, owner, dependencies, and `[[related notes]]`; verify Dataview-compatible inline Markdown lines are written under `## Tasks`.
- [ ] **Bidirectional Markdown sync**: Toggle a checkbox or edit `[due:: ...]` directly in Markdown and verify Project Dashboard and Tasks view update immediately; toggle completion in the UI and confirm Markdown updates to `- [x]` with `[completed:: YYYY-MM-DD]`.
- [ ] **Safe task deletion & cycle prevention**: Attempt to create a circular task dependency and verify rejection; delete a prerequisite task and confirm remaining tasks, headings, and YAML frontmatter stay intact without dangling dependency IDs.
- [ ] **Milestones**: Create milestones with planned/actual dates, deliverables, and linked notes; mark achieved and verify `actual` date persists cleanly under `## Milestones`.
- [ ] **Progress policy & manual override**: Confirm auto progress updates as tasks progress/complete, then set a manual `progress` override in Edit Project and confirm manual override takes precedence until cleared via "Switch to auto progress".
- [ ] **Persistence across restart**: Reload Obsidian and verify all tasks, milestones, IDs, dates, and progress values remain intact.

### Phase 3 Verification Checklist

- [ ] **Timeline scales & zoom**: Switch between Day, Week, and Month views, adjust zoom (`−`, `100%`, `+`), and click **Today** to confirm smooth alignment with the Today indicator line.
- [ ] **Drag & resize persistence**: Drag a task bar horizontally to reschedule and drag both left/right handles to change duration; confirm dates update immediately in Markdown and survive restart, and resizing cannot invert `startDate > dueDate`.
- [ ] **Dependencies & conflicts**: Link task B to depend on task A and confirm an SVG arrow renders; drag task B earlier than task A's end date and verify a conflict warning highlights the edge and bar.
- [ ] **Critical Path & milestones**: Toggle **Critical path** to confirm zero-slack tasks highlight; click a milestone diamond (`◆`) to edit its date/status and verify the marker moves immediately.
- [ ] **Theme & performance**: Toggle Obsidian Light/Dark themes and confirm clean contrast across bars, handles, SVG connectors, and milestone markers.

### Phase 4 Verification Checklist

- [ ] **Kanban drag & persistence**: Drag a task card from **To Do** to **Done** in **Kanban Board**; verify the Markdown file updates to `- [x]` with `[completed:: YYYY-MM-DD]`, zero duplicate tasks appear, and Dashboard/Task List/Gantt/Calendar update immediately.
- [ ] **Configurable Kanban columns**: Edit columns and WIP limits in **Settings → Project Forge → Kanban & Calendar** and confirm the board updates cleanly without duplicating tasks.
- [ ] **Calendar Monthly & Weekly views**: Switch between Month and Week modes, navigate across months/weeks, toggle Tasks/Milestones/Project dates, and verify dates match underlying Markdown metadata.
- [ ] **Quick create & consistent filters**: Click `+` on a calendar day or Kanban column to verify pre-filled due date/status, and confirm search/project/priority filters match Task List behavior.

### Phase 5 Verification Checklist

- [ ] **Non-destructive note linking**: Run `Project Forge: Link note to project`, search an existing vault note, leave the YAML metadata toggle **off**, and confirm the project note gains a `[[wikilink]]` under `## Related Notes` while the existing note's timestamp/content stays completely unchanged.
- [ ] **Rename resilience**: Rename a linked note inside Obsidian and confirm it still opens directly from **Knowledge Hub → Related notes** and **Knowledge Timeline**.
- [ ] **Flexible meeting notes**: Link any existing meeting note (any format/template) and verify **Knowledge Hub → Meetings** surfaces its date, participants, decisions, and action items.
- [ ] **Decision log & timeline**: Record a decision via `Project Forge: Record project decision`, complete a task, and achieve a milestone; verify **Knowledge Hub → Timeline** lists all real project events chronologically with working click-to-open navigation.

### Phase 6 Verification Checklist

- [ ] **Portfolio Dashboard & KPIs**: Create at least 3 projects with different statuses, categories, tasks, and milestones; open `Project Forge: Open Portfolio Dashboard` and verify KPIs (Active, Average progress, At risk, Overdue tasks, Upcoming milestones) match individual Project Dashboards.
- [ ] **Filtering, Grouping & Saved Filters**: Filter by category/status/tag/owner, group by Category or Status, save a filter preset via **Save filter**, reload Obsidian, and verify the saved view persists and restores identical filter state.
- [ ] **Portfolio Timeline / Gantt**: Switch to **Portfolio Timeline**, toggle Week/Month/Quarter scales and Zoom, click project bars to open their Dashboard, click milestone pins to edit milestones, and verify unscheduled projects appear in the drawer.
- [ ] **Custom Status Workflow & Alerts**: Configure custom categories and a custom status workflow in **Settings → Project Forge → Portfolio & Workflows**, trigger a one-click `→ <nextStatus>` transition, and verify **Milestones & Overdue** updates immediately when completing an overdue task inline.

### Phase 7 Verification Checklist

- [ ] **WBS & Workload**: Create a parent task and child tasks via `Project Control → WBS & Baselines → + Child`, assign estimated/actual hours, and verify WBS numbering (`1`, `1.1`, `1.2`), rolled-up progress/hours, and per-owner workload table.
- [ ] **Baselines in Gantt & Control**: Click **Set baseline** in Gantt or WBS, drag a task forward by several days, and verify the baseline ghost bar and `+Nd` slippage variance appear accurately.
- [ ] **Risks, Issues, Change Log & Custom Fields**: Record a high/critical risk, an open issue, a change log entry, and a custom YAML field; confirm none of the risk/issue checkboxes appear as project tasks and verify Project Health Indicators reflect the active risks/issues.
- [ ] **Markdown Reports Export**: Preview all 5 report types in **Project Control → Reports**, click **Export to Markdown note**, and confirm the generated `.md` note opens cleanly in Obsidian.

### Phase 8 Verification Checklist

- [ ] **Offline External Link Manager**: Run `Project Forge: Add external link to project`, enter a GitHub, Google Drive, SharePoint, or generic URL, confirm offline provider/type/ref auto-detection, verify it persists cleanly under `## External Links` in Markdown, and confirm `javascript:` or credentialed URLs (`user:pass@`) are rejected.
- [ ] **Zero-Network Default & Explicit Consent**: With **Settings → Project Forge → External Integrations** left **off** (default), verify all core views and External Links work completely offline and adapter **Test connection** / **Fetch items** controls stay disabled.
- [ ] **Independent Adapter Opt-In & Session Tokens**: Enable external integrations, independently enable and grant consent for one adapter (e.g. GitHub), set a session token, run **Test connection** and **Fetch items**, import a fetched item as a task or link, then reload Obsidian and confirm the session token was wiped and never written to Markdown or `data.json`.

## Extending Project Forge

See [ARCHITECTURE.md](./ARCHITECTURE.md) and [DATA_MODEL.md](./DATA_MODEL.md) for module boundaries, property mapping contracts, and planned extension points for views, storage adapters, and optional external integrations.

## Submitting Changes

1. Create a focused branch for a single task or roadmap phase item.
2. Include unit tests for all new or modified logic.
3. Update `CHANGELOG.md` and relevant documentation if behavior or architecture changes.
4. Ensure CI checks (`format:check`, `lint`, `typecheck`, `test`, `build`) pass before opening a pull request.

### Phase 9 Checklist (Optional Knowledge Automation)

- [ ] `knowledgeAutomationEnabled` defaults to `false` and core offline features have zero dependency on automation.
- [ ] All heuristics in `KnowledgeAutomationEngine` are pure, deterministic, local-only, and make zero network requests.
- [ ] Automation never mutates notes silently — all task imports, suggestions, summary exports, and note links require explicit user action.
