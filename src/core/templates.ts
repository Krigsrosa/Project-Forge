import type { ProjectTemplate } from "../models/types";
import { addIsoDays, isValidIsoDate } from "../utils/dates";
import { generateTaskId } from "../utils/identifiers";

export const BUILTIN_PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: "standard",
    name: "Standard project",
    description:
      "Balanced structure with overview, objectives, tasks, milestones, related notes, and documents.",
    body: `# {{project_name}}

## Overview

{{description}}

## Objectives

- 

## Tasks

- [ ] Define initial scope and deliverables

## Milestones

- [ ] Kickoff

## Related Notes

## Documents

## Notes
`,
  },
  {
    id: "minimal",
    name: "Minimal project",
    description: "Lightweight note with overview, tasks, and free-form notes.",
    body: `# {{project_name}}

{{description}}

## Tasks

- [ ] 

## Notes
`,
  },
  {
    id: "research",
    name: "Research & analysis",
    description:
      "Knowledge-focused template for investigations, literature reviews, and design spikes.",
    body: `# {{project_name}}

## Problem Statement

{{description}}

## Key Questions

- 

## Tasks

- [ ] Gather initial references

## Milestones

- [ ] Findings review

## Findings & Analysis

## Decisions

## Related Notes
`,
  },
  {
    id: "technical",
    name: "Engineering & R&D project",
    description:
      "Structured scope, deliverables/milestones, useful links (references, analysis, meetings), ongoing tasks, decisions, lab tests, and insights.",
    body: `# 📜 Scope: {{project_name}}

> [!abstract] {{description}}

## Milestones

- [ ] X2 — Definition of design & requirements
- [ ] X3 — Lab simulations and evaluation
- [ ] X4 — Industrial trials
- [ ] X5 — Qualification process

## Useful Links

### 1. Reference Folder
- \`{{project_folder}}/references\`

### 2. Relevant Documents
- \`{{project_folder}}/documentation\`

### 3. Analysis
- Folder: \`{{project_folder}}/analysis\`

### 4. Meetings
- Folder: \`{{project_folder}}/meetings\`

## Tasks

- [ ] Define initial work packages and deliverables

## Decisions

## Lab Tests

## Related Notes

## Obs. & Insights

- 
`,
  },
];

export interface TemplateContext {
  project_name: string;
  description: string;
  status: string;
  priority: string;
  start_date: string;
  end_date: string;
  owner: string;
  project_folder?: string;
  project_id?: string;
}

export interface QuickNoteTemplateContext {
  title: string;
  project_name: string;
  project_id: string;
  project_path: string;
  project_folder: string;
  date: string;
  end_date?: string;
  meeting_type?: string;
  attendees?: string[];
  status?: string;
}

export const MEETING_TYPES: readonly string[] = [
  "Weekly",
  "Steering",
  "Technical",
  "Kick-off",
];

export const DEFAULT_MEETING_NOTE_TEMPLATE = `---
cssclasses:
  - full-table
tags:
  - meeting
links:
  - "[[{{project_path}}|{{project_name}}]]"
project_id: {{project_id}}
project: "[[{{project_path}}|{{project_name}}]]"
attendees: [{{attendees_yaml}}]
date: {{date}}
meeting_type: {{meeting_type}}
---
____________________________________________________________________
# 📢 Meeting: {{title}}

## Useful Links 🔗

- **Reference Project File:** [[{{project_path}}|{{project_name}}]]
- **Relevant Documents:** 
- **Previous Meeting:** 

## Action Items

- [ ] 🚀 Action item (Output) → **@Owner**

## Decisions

- 

## 💬 Notes

- 

**Next Meeting:** *TBD*
`;

export const DEFAULT_ANALYSIS_NOTE_TEMPLATE = `---
cssclasses:
  - full-table
  - pen-gray
  - page-grid
tags:
  - analysis
links:
  - "[[{{project_path}}|{{project_name}}]]"
project_id: {{project_id}}
project: "[[{{project_path}}|{{project_name}}]]"
type: analysis
start_date: {{date}}
end_date: {{end_date}}
status: {{status}}
---
# 📋 Analysis: {{title}}

## Useful Links 🔗

### 1. Reference Folder
- \`{{project_folder}}/references\`

### 2. Relevant Documents
- **Reference Project File:** [[{{project_path}}|{{project_name}}]]

## Ongoing Tasks

- [ ] 

## Obs. & Insights 🧐

- 

## 🔬 Analysis

- 
`;

export function getBuiltInTemplate(templateId: string): ProjectTemplate {
  return (
    BUILTIN_PROJECT_TEMPLATES.find((tpl) => tpl.id === templateId) ??
    BUILTIN_PROJECT_TEMPLATES[0]!
  );
}

/**
 * Strips leading YAML frontmatter from a custom user template note so Project
 * Forge can prepend clean generated frontmatter without duplicating `---` blocks.
 */
export function stripLeadingFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown);
  if (!match) {
    return markdown;
  }
  return markdown.slice(match[0].length).replace(/^\r?\n+/, "");
}

/**
 * Replaces supported `{{token}}` placeholders in a Markdown template body.
 */
export function renderTemplateBody(
  templateBody: string,
  context: TemplateContext,
): string {
  const tokens: Record<string, string> = {
    project_name: context.project_name,
    title: context.project_name,
    description: context.description,
    status: context.status,
    priority: context.priority,
    start_date: context.start_date,
    end_date: context.end_date,
    owner: context.owner,
    project_folder: context.project_folder ?? "",
    project_id: context.project_id ?? "",
  };

  const symbolIds = new Map<string, string>();
  const resolveSymbolId = (key: string): string => {
    const existing = symbolIds.get(key);
    if (existing) return existing;
    const created = generateTaskId();
    symbolIds.set(key, created);
    return created;
  };

  // Resolve relative date placeholders like `{{start+7d}}`, `{{start-3d}}`, `{{end-14d}}`
  // and symbolic task IDs like `{{id:design}}` for dependencies/WBS in templates.
  const withDynamic = templateBody
    .replace(
      /\{\{\s*(start|end)\s*([+-]\d+)d\s*\}\}/gi,
      (match, anchor: string, offsetRaw: string) => {
        const base =
          anchor.toLowerCase() === "start"
            ? context.start_date
            : context.end_date;
        const offset = Number(offsetRaw);
        if (base && isValidIsoDate(base) && Number.isFinite(offset)) {
          return addIsoDays(base, offset);
        }
        return match;
      },
    )
    .replace(/\{\{\s*id:([a-z0-9_-]+)\s*\}\}/gi, (_m, key: string) =>
      resolveSymbolId(key.toLowerCase()),
    );

  return withDynamic.replace(
    /\{\{\s*([a-z_]+)\s*\}\}/g,
    (match, key: string) => {
      if (Object.prototype.hasOwnProperty.call(tokens, key)) {
        return tokens[key] ?? "";
      }
      return match;
    },
  );
}

/**
 * Renders a Meeting or Analysis note template with project context placeholders.
 */
export function renderQuickNoteTemplate(
  template: string,
  context: QuickNoteTemplateContext,
): string {
  const attendeesYaml = (context.attendees ?? [])
    .map((a) => `"${a.replace(/"/g, '\\"')}"`)
    .join(", ");

  const tokens: Record<string, string> = {
    title: context.title,
    project_name: context.project_name,
    project_id: context.project_id,
    project_path: context.project_path.replace(/\.md$/i, ""),
    project_folder: context.project_folder,
    date: context.date,
    end_date: context.end_date ?? "",
    meeting_type: context.meeting_type ?? "Weekly",
    attendees_yaml: attendeesYaml,
    status: context.status ?? "active",
  };

  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(tokens, key)) {
      return tokens[key] ?? "";
    }
    return match;
  });
}
