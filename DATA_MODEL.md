# Data Model & Storage Strategy

This document specifies the versioned data model, Markdown/YAML storage strategy, property mapping mechanism, and migration policy for **Project Forge**.

## 1. Design Principles

1. **Human-readable & portable**: Every project, task, and milestone remains readable and editable in any plain-text editor.
2. **Non-destructive**: Existing YAML frontmatter keys, note body sections, tags, and links in user notes are never silently overwritten or deleted.
3. **Stable identity**: Entities are identified by immutable IDs (`project_forge_id`), never by note title or file path. Renaming or moving a file must never break relationships.
4. **Right-sized YAML**: YAML frontmatter holds concise, structured scalar metadata and short lists. Large collections (tasks, milestones, risks, decision logs) are **not** stuffed into deeply nested YAML arrays.

## 2. Schema Versioning

- **Plugin Settings Schema**: Tracked via `settingsVersion` (current: `1`) in `.obsidian/plugins/project-forge/data.json`.
- **Project Document Schema**: Tracked via an optional `project_forge_schema` field (defaulting to `1` when omitted) so existing notes remain clean and backward compatible.

## 3. Core Entities (Schema v1)

### 3.1 Project

A project is represented by a standard Markdown note. Project Forge recognizes a note as a project when:

1. It is within the configured vault scope (`managedFolders` if non-empty, and not inside `excludedFolders`), **and**
2. Its frontmatter property mapped to `type` equals `projectTypeValue` (default: `"project"`), **or** it contains a valid `project_forge_id`.

| Canonical Field    | Default YAML Key       | Type                      | Required                               | Description                                                                       |
| ------------------ | ---------------------- | ------------------------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| `id`               | `project_forge_id`     | `string` (`pf-<8 alnum>`) | Yes (auto-assigned on creation)        | Stable unique identifier.                                                         |
| `type`             | `type`                 | `string`                  | Yes                                    | Entity discriminator (default `"project"`).                                       |
| `name`             | `project_name`         | `string`                  | Optional (falls back to note filename) | Display name of the project.                                                      |
| `description`      | `description`          | `string`                  | Optional                               | Short project summary.                                                            |
| `category`         | `category`             | `string`                  | Optional                               | Optional portfolio category (e.g., `Product`, `Research`, `Operations`).          |
| `status`           | `status`               | `string`                  | Optional (default from settings)       | Lifecycle status (e.g., `planned`, `active`, `on-hold`, `completed`, `archived`). |
| `priority`         | `priority`             | `string`                  | Optional (default from settings)       | Priority level (e.g., `low`, `medium`, `high`, `critical`).                       |
| `startDate`        | `start_date`           | `YYYY-MM-DD`              | Optional                               | Planned or actual start date.                                                     |
| `endDate`          | `end_date`             | `YYYY-MM-DD`              | Optional                               | Planned or target end date.                                                       |
| `progress`         | `progress`             | `number` (`0`–`100`)      | Optional                               | Completion percentage (auto-calculated or manually overridden).                   |
| `progressMode`     | `progress_mode`        | `"auto" \| "manual"`      | Optional (default `"auto"`)            | Controls whether progress derives from tasks or uses manual value.                |
| `owner`            | `owner`                | `string`                  | Optional                               | Responsible person or role (plain text or wikilink).                              |
| `tags`             | `tags`                 | `string[]`                | Optional                               | Standard Obsidian tags.                                                           |
| `customProperties` | _(preserved verbatim)_ | `Record<string, unknown>` | —                                      | Any extra user YAML properties are preserved untouched.                           |

#### Example Project Note

```markdown
---
type: project
project_forge_id: "pf-7k3m9x2q"
project_name: "Website Redesign"
status: "active"
priority: "high"
start_date: 2027-01-10
end_date: 2027-06-30
progress: 25
owner: "Alex"
tags:
  - project
---

# Website Redesign

## Overview

## Objectives

## Tasks

## Milestones

## Related Notes

## Documents

## Notes
```

### 3.2 Tasks (Introduced in Phase 2)

**Storage Evaluation**: Storing dozens or hundreds of tasks inside a project's YAML frontmatter degrades readability, breaks Obsidian Properties UI usability, and creates merge conflicts. Therefore, Project Forge will support two clean, interoperable Markdown representations (configurable per vault/project):

1. **Inline Markdown Task Items (Default for lightweight projects)** — Standard Obsidian checkboxes inside the project note (e.g., under `## Tasks`) augmented with compact inline metadata tokens and stable IDs (`#pft-xxxxxxxx`), compatible with standard Markdown viewers and the Obsidian Tasks ecosystem.
2. **Task-per-Note (Recommended for complex projects)** — Individual Markdown notes with `type: task`, `project_forge_id: "pft-xxxxxxxx"`, and `project_id: "pf-xxxxxxxx"`, allowing rich task descriptions, sub-notes, backlinks, and full Obsidian Properties editing.

Key Task properties:

- `id` (`pft-<id>`), `projectId` (`pf-<id>`), `title`, `description`, `status`, `priority`
- `startDate`, `dueDate`, `completedDate` (ISO `YYYY-MM-DD`)
- `progress` (`0`–`100`), `owner`, `dependencies` (`string[]` of task IDs), `relatedNotes` (wikilinks/paths)

### 3.3 Milestones (Introduced in Phase 2)

Stored either as structured Markdown list items under `## Milestones` (with stable IDs `pfm-<id>`) or as dedicated notes (`type: milestone`, `project_id: "pf-<id>"`).

Key Milestone properties:

- `id` (`pfm-<id>`), `projectId` (`pf-<id>`), `title`, `status` (`planned`, `in-progress`, `achieved`, `missed`)
- `plannedDate`, `actualDate` (ISO `YYYY-MM-DD`)
- `deliverables` (`string[]`), `relatedNotes` (`string[]`)

### 3.4 Dependencies & Relationships (Phases 2–5)

- **Task dependencies** reference stable task IDs (`depends_on: ["pft-a1b2c3d4"]`) so renaming tasks never breaks links.
- **Cycle prevention**: Before persisting any dependency, a pure topological/DFS cycle detector validates the DAG and rejects cycles.
- **Related notes & Knowledge links (Phase 5)**: Standard Obsidian wikilinks (`[[Note Name]]`) or frontmatter `project_id` references so Obsidian's native rename-link refactoring keeps relationships intact automatically.

### 3.5 Risks, Decisions & External Links (Phases 5, 7, 8)

- **Decision Log / Risk Register**: Stored as Markdown tables, structured sections, or linked notes — never proprietary JSON blobs.
- **External Links**: Stored as standard Markdown links or a compact list of `{ label, url, category }` entries. **Credentials, OAuth tokens, and API keys are never stored in Markdown.**

## 4. Property Mapping

To support non-destructive integration with existing vaults, every canonical Project Forge frontmatter key is mapped via `settings.propertyMapping`:

```json
{
  "type": "type",
  "id": "project_forge_id",
  "name": "project_name",
  "description": "description",
  "category": "category",
  "status": "status",
  "priority": "priority",
  "startDate": "start_date",
  "endDate": "end_date",
  "progress": "progress",
  "owner": "owner",
  "tags": "tags"
}
```

Validation guarantees that mapped property keys are non-empty and unique so two canonical fields can never collide and overwrite each other.

## 5. Date Representation Standard

All dates stored by Project Forge use calendar-only **ISO 8601 (`YYYY-MM-DD`)** strings without time or timezone offsets.

- Prevents off-by-one day shifts across timezones when vaults sync between devices.
- Sorts lexicographically in Markdown, YAML, Dataview, and Obsidian Properties.

## 6. Migration Strategy

### Settings Migrations (`data.json`)

- `normalizeSettings(raw)` inspects `settingsVersion`.
- Older versions run sequential, idempotent migrators (`v1 -> v2 -> ...`).
- Unknown fields are ignored safely; missing fields receive defaults without losing existing user values.
- Future versions newer than the installed plugin are handled defensively without destructive overwrites.

### Document Schema Migrations (Markdown Notes)

- Project Forge **never** bulk-rewrites a user's vault silently on plugin update.
- Readers remain backward compatible with prior schema versions (e.g., supporting notes without `project_forge_schema`).
- If a future phase introduces an optional schema upgrade, it will be:
  1. Explicitly opt-in via a user-triggered command/wizard,
  2. Previewed before writing (dry-run report), and
  3. Reversibly documented in `CHANGELOG.md` and `DATA_MODEL.md`.
