# Project Forge — User & Configuration Guide

**Project Forge** is an open-source, offline-first, Markdown-first project management plugin for **Obsidian** (Desktop & Mobile). Every project, task, milestone, decision, lab test, risk, issue, change log entry, and external link lives directly inside your vault's Markdown notes — no external database, no lock-in, and zero telemetry.

---

## 1. Installation (No Node.js Required)

1. Download the latest `project-forge-<version>.zip` from **GitHub Releases** (or download the `project-forge-plugin` artifact from the latest green **CI** run on GitHub Actions).
2. Extract the 3 files (`manifest.json`, `main.js`, `styles.css`) into your Obsidian vault at:
   ```
   <Your Vault>/.obsidian/plugins/project-forge/
   ```
3. In Obsidian, open **Settings → Community Plugins**, reload plugins, and enable **Project Forge**.

### Trying the Included Demo Vault

To explore all views immediately with realistic data, copy the folder `examples/demo-vault/Projects/` from this repository into your vault root. It includes **3 ready-to-use projects** with tasks, categories (`task`, `lab`, `analysis`), dependencies, milestones, decisions, laboratory tests, risks, issues, meeting notes, and analysis notes:

- `Projects/Next-Gen Alloy Qualification/` (R&D / metallurgy)
- `Projects/Customer Portal Redesign/` (Product / UX)
- `Projects/Plant Energy Optimization/` (Operations with overdue/at-risk alerts)

---

## 2. Project Folder Structure & Note Organization

When you create a new project via the **New Project Wizard**:

- Each project is created inside your configured root folder (default: `Projects/`):
  ```
  Projects/
    <Project Name>/
      <Project Name>.md
      meetings/
      analysis/
      references/
      documentation/
  ```
- You can rename or change the root folder (`Default new project folder`) and customize the auxiliary subfolders anytime in **Settings → Project Forge**.
- **Moving existing notes:** If notes elsewhere in your vault match a project by name, metadata, or wikilinks, Project Forge prompts you with **Move related notes** (also available anytime via **Organize related notes** on the Project Dashboard). Moving uses Obsidian's `fileManager.renameFile`, keeping all `[[wikilinks]]` intact.

---

## 3. Core Views & Workflows

Click the **Project Forge** ribbon icon (or run **Open Project Explorer**) to open the **Portfolio Dashboard** directly in a main tab.

| View                                | Purpose                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Portfolio Dashboard & Timeline**  | Multi-project KPIs, custom categories, status workflows, multi-project Gantt timeline, progress vs. schedule comparison, alerts (overdue tasks & upcoming milestones), and saved filters.                                                                                                              |
| **Project Dashboard**               | Single-project hub with progress bar, **Quick Actions** (`+ Meeting note`, `+ Analysis note`, `+ Lab test`, `+ Decision`, `Organize related notes`), interactive tasks & milestones, related notes, external links, and preserved custom YAML properties.                                              |
| **Task List & Kanban Board**        | Create/edit tasks with categories (**Task**, **Lab**, **Analysis**), priorities, owners, dates, progress, WBS parent tasks, effort hours, and dependencies. Kanban supports drag-and-drop, WIP limits, and priority/category filtering.                                                                |
| **Interactive Gantt Chart**         | Daily/Weekly/Monthly scales, zoom (50%–250%), pointer drag/resize rescheduling, dependency arrows, Critical Path (CPM) highlight, milestone diamonds, and schedule baseline ghost bars.                                                                                                                |
| **Calendar View**                   | Monthly and Weekly schedules showing task deadlines, milestones, and project dates with 1-click task creation per day.                                                                                                                                                                                 |
| **Knowledge Hub**                   | Connects vault notes non-destructively across 5 tabs: **Related notes**, **Meetings**, **Decisions** (with vault note dropdown & evidence attachments in `documentation/`), **Lab Tests** (traceability codes, start/forecast/actual dates, report note & PDF/PNG/DOCX attachments), and **Timeline**. |
| **Project Control & Reports**       | WBS hierarchy tree with rolled-up progress/hours, Risk Register, Issue Tracker, Change Log, Project Health score, Workload breakdown, Custom YAML editor, and 5 Markdown report exports.                                                                                                               |
| **External Links & Integrations**   | Offline-first External Link Manager + optional, strictly opt-in connectors (GitHub, GitLab, Google Drive, SharePoint, Planner, Teams) with session-only tokens.                                                                                                                                        |
| **Knowledge Automation (Optional)** | Disabled by default. When enabled in Settings, provides 100% local meeting action-item extraction, rule-based task suggestions, automated Markdown status summaries, and note relationship suggestions.                                                                                                |

---

## 4. Templates & Configuration

All settings are stored in `.obsidian/plugins/project-forge/data.json` and can be customized without touching existing notes:

- **Project Templates:** Choose between `Standard`, `Minimal`, `Research & analysis`, `Engineering & R&D`, or point to your own Markdown template note (`Custom template note path`).
- **Meeting & Analysis Quick Templates:** Built-in templates power `+ Meeting note` and `+ Analysis note` on the Dashboard (saving into `meetings/` and `analysis/`). You can override either with your own vault notes in **Settings → Project templates**.
- **YAML Property Mappings:** Map Project Forge fields (`type`, `id`, `name`, `status`, `priority`, `category`, `start_date`, `end_date`, `progress`, `owner`, `tags`) to match your existing vault conventions. Unrelated YAML frontmatter is always preserved verbatim.
- **Custom Status Workflows & Kanban Columns:** Define custom statuses, semantic phases, allowed transitions, and Kanban columns with WIP limits.

---

## 5. Privacy, Offline-First & Mobile Guarantee

- Works **100% offline** on Desktop (Windows, macOS, Linux) and Mobile (iOS, Android) with `isDesktopOnly: false`.
- **Zero telemetry** and **zero runtime npm dependencies**.
- External integrations and Knowledge Automation are both **disabled by default** (`opt-in`). Integration tokens are kept strictly in session memory and cleared when Obsidian closes or unloads the plugin.
