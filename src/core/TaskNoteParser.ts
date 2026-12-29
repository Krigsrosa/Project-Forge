import {
  TASK_CATEGORIES,
  TASK_STATUSES,
  type TaskCategory,
  type TaskRecord,
  type TaskStatus,
} from "../models/types";
import { isValidForgeId } from "../utils/identifiers";
import { coerceFrontmatterDate } from "./ProjectParser";

/**
 * Task-per-Note parser & builder (`DATA_MODEL.md` §3.2):
 * Recognizes standalone Markdown notes with `type: task`, `project_forge_id: pft-*`,
 * and `project_id: pf-*` so complex tasks with specs, images, and backlinks stay
 * synchronized across Task List, Gantt, Kanban, Calendar, and WBS.
 */

export function isTaskNoteFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
): boolean {
  if (!frontmatter) return false;
  const rawType = frontmatter.type;
  const rawProjectId = frontmatter.project_id;
  return (
    typeof rawType === "string" &&
    rawType.trim().toLowerCase() === "task" &&
    typeof rawProjectId === "string" &&
    isValidForgeId(rawProjectId.trim(), "pf")
  );
}

function coerceString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function coerceStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter(Boolean);
  }
  if (typeof value === "string" && value.trim().length > 0) {
    return value
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Parses a standalone Task-per-Note Markdown file's frontmatter into a `TaskRecord`.
 */
export function parseTaskFromNoteFrontmatter(
  filePath: string,
  basename: string,
  frontmatter: Record<string, unknown> | null | undefined,
  defaultPriority: string,
): TaskRecord | null {
  if (!isTaskNoteFrontmatter(frontmatter) || !frontmatter) {
    return null;
  }

  const projectId = coerceString(frontmatter.project_id);
  const rawId = coerceString(frontmatter.project_forge_id);
  const id = isValidForgeId(rawId, "pft")
    ? rawId
    : `pft-note-${basename.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "00000000"}`;

  const rawStatus = coerceString(frontmatter.status).toLowerCase();
  const status: TaskStatus = (TASK_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as TaskStatus)
    : "todo";

  const rawCategory = coerceString(frontmatter.category).toLowerCase();
  const category: TaskCategory = (
    TASK_CATEGORIES as readonly string[]
  ).includes(rawCategory)
    ? (rawCategory as TaskCategory)
    : "task";

  const rawProgress = coerceNumber(frontmatter.progress);
  const progress =
    status === "done"
      ? 100
      : rawProgress !== null
        ? Math.max(0, Math.min(100, Math.round(rawProgress)))
        : 0;

  const dependencies = coerceStringList(frontmatter.depends_on).filter((d) =>
    isValidForgeId(d.split(":")[0]?.replace(/[+-]\d+d$/i, "") ?? "", "pft"),
  );

  const rawParent = coerceString(frontmatter.parent_task_id);
  const parentTaskId = isValidForgeId(rawParent, "pft") ? rawParent : null;

  return {
    id,
    projectId,
    title: coerceString(frontmatter.title) || basename,
    description: coerceString(frontmatter.description),
    status,
    category,
    priority: coerceString(frontmatter.priority) || defaultPriority,
    startDate: coerceFrontmatterDate(frontmatter.start_date),
    dueDate: coerceFrontmatterDate(frontmatter.due_date),
    completedDate: coerceFrontmatterDate(frontmatter.completed_date),
    progress,
    owner: coerceString(frontmatter.owner),
    dependencies,
    parentTaskId,
    estimatedHours: coerceNumber(frontmatter.estimated_hours),
    actualHours: coerceNumber(frontmatter.actual_hours),
    baselineStartDate: coerceFrontmatterDate(frontmatter.baseline_start_date),
    baselineDueDate: coerceFrontmatterDate(frontmatter.baseline_due_date),
    relatedNotes: coerceStringList(frontmatter.related_notes).map((n) =>
      n.replace(/^\[\[|\]\]$/g, ""),
    ),
    lineIndex: -1,
    hasExplicitId: isValidForgeId(rawId, "pft"),
    storageMode: "note",
    noteFilePath: filePath,
  };
}

function yamlStr(value: string): string {
  return JSON.stringify(value);
}

/**
 * Builds the initial Markdown content when promoting an inline task to a
 * dedicated Task-per-Note file.
 */
export function buildTaskNoteMarkdown(
  task: TaskRecord,
  projectName: string,
  projectFilePath: string,
): string {
  const fmLines: string[] = [
    "---",
    "type: task",
    `project_forge_id: ${yamlStr(task.id)}`,
    `project_id: ${yamlStr(task.projectId)}`,
    `project: ${yamlStr(`[[${projectFilePath.replace(/\.md$/i, "")}|${projectName}]]`)}`,
    `title: ${yamlStr(task.title)}`,
    `status: ${yamlStr(task.status)}`,
    `category: ${yamlStr(task.category ?? "task")}`,
    `priority: ${yamlStr(task.priority)}`,
    `progress: ${Math.round(task.progress)}`,
  ];

  if (task.owner) fmLines.push(`owner: ${yamlStr(task.owner)}`);
  if (task.startDate) fmLines.push(`start_date: ${task.startDate}`);
  if (task.dueDate) fmLines.push(`due_date: ${task.dueDate}`);
  if (task.completedDate) fmLines.push(`completed_date: ${task.completedDate}`);
  if (task.description) fmLines.push(`description: ${yamlStr(task.description)}`);
  if (task.parentTaskId) {
    fmLines.push(`parent_task_id: ${yamlStr(task.parentTaskId)}`);
  }
  if (task.estimatedHours !== null && task.estimatedHours !== undefined) {
    fmLines.push(`estimated_hours: ${task.estimatedHours}`);
  }
  if (task.actualHours !== null && task.actualHours !== undefined) {
    fmLines.push(`actual_hours: ${task.actualHours}`);
  }
  if (task.baselineStartDate) {
    fmLines.push(`baseline_start_date: ${task.baselineStartDate}`);
  }
  if (task.baselineDueDate) {
    fmLines.push(`baseline_due_date: ${task.baselineDueDate}`);
  }
  if (task.dependencies.length > 0) {
    fmLines.push("depends_on:");
    for (const dep of task.dependencies) {
      fmLines.push(`  - ${yamlStr(dep)}`);
    }
  }
  if (task.relatedNotes.length > 0) {
    fmLines.push("related_notes:");
    for (const note of task.relatedNotes) {
      fmLines.push(`  - ${yamlStr(`[[${note}]]`)}`);
    }
  }
  fmLines.push("---");

  return [
    ...fmLines,
    "",
    `# ${task.title}`,
    "",
    task.description ? `${task.description}\n` : "",
    "## Specification",
    "",
    "## Sub-checklist",
    "",
    "- [ ] ",
    "",
    "## Notes",
    "",
  ].join("\n");
}
