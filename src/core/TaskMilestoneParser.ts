import {
  MILESTONE_STATUSES,
  TASK_CATEGORIES,
  TASK_STATUSES,
  type MilestoneFilter,
  type MilestoneRecord,
  type MilestoneStatus,
  type ProjectProgressSummary,
  type ProjectRecord,
  type TaskCategory,
  type TaskFilter,
  type TaskGroup,
  type TaskGroupBy,
  type TaskRecord,
  type TaskSortOptions,
  type TaskStatus,
} from "../models/types";
import {
  compareIsoDates,
  formatLocalDateToIso,
  isValidIsoDate,
} from "../utils/dates";
import { isValidForgeId } from "../utils/identifiers";
import {
  buildIgnoredLineMask,
  extractBalancedInlineFields,
  findSafeLineByExplicitId,
  getLineIndent,
  sanitizeMarkdownInlineTitle,
  stripBalancedInlineFields,
} from "./MarkdownSectionUtils";
import { parseObsidianTasksEmoji } from "./ObsidianInterop";

const INLINE_FIELD_PATTERN = /\[([a-z_]+)::\s*([^\]]*)\]/gi;
const WIKILINK_PATTERN = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
const TASK_LINE_PATTERN = /^(\s*[-*+]\s+\[([ xX\-/])\])\s+(.+)$/;
const MILESTONE_CHECKBOX_PATTERN = /^(\s*[-*+]\s+\[([ xX\-/])\])\s+(.+)$/;
const MILESTONE_BULLET_PATTERN = /^(\s*[-*+])\s+(.+)$/;

interface ParsedInlineData {
  cleanTitle: string;
  fields: Record<string, string>;
  relatedNotes: string[];
}

function hashToSuffix(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
}

/**
 * Generates a deterministic in-memory fallback ID for plain Markdown tasks
 * written by hand without an explicit `[id:: pft-...]` token.
 */
export function deriveFallbackTaskId(
  projectId: string,
  lineIndex: number,
  title: string,
): string {
  return `pft-${hashToSuffix(`${projectId}:${lineIndex}:${title.trim()}`)}`;
}

/**
 * Generates a deterministic in-memory fallback ID for plain Markdown milestones
 * written by hand without an explicit `[id:: pfm-...]` token.
 */
export function deriveFallbackMilestoneId(
  projectId: string,
  lineIndex: number,
  title: string,
): string {
  return `pfm-${hashToSuffix(`${projectId}:${lineIndex}:${title.trim()}`)}`;
}

function sanitizeInlineValue(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]]/g, "")
    .trim();
}

function parseInlineMetadata(rawText: string): ParsedInlineData {
  const fields: Record<string, string> = {};
  const relatedNotesSet = new Set<string>();

  for (const field of extractBalancedInlineFields(rawText)) {
    fields[field.key] = field.value;
  }

  const withoutFields = stripBalancedInlineFields(rawText);

  let firstLinkLabel = "";
  const withoutLinks = withoutFields.replace(
    WIKILINK_PATTERN,
    (match, target: string) => {
      const cleaned = target.trim();
      if (cleaned.length > 0) {
        relatedNotesSet.add(cleaned);
        if (!firstLinkLabel) {
          const aliasMatch = /\|([^\]]+)\]\]$/.exec(match);
          firstLinkLabel = (aliasMatch?.[1] ?? cleaned).trim();
        }
      }
      return " ";
    },
  );

  const cleanTitle =
    withoutLinks.replace(/\s+/g, " ").trim() || firstLinkLabel;
  return {
    cleanTitle,
    fields,
    relatedNotes: [...relatedNotesSet],
  };
}

function parseListField(raw: string | undefined, separator: RegExp): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(separator)) {
    const cleaned = part.trim();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function isTaskStatus(value: string | undefined): value is TaskStatus {
  return (
    value !== undefined && (TASK_STATUSES as readonly string[]).includes(value)
  );
}

function isMilestoneStatus(
  value: string | undefined,
): value is MilestoneStatus {
  return (
    value !== undefined &&
    (MILESTONE_STATUSES as readonly string[]).includes(value)
  );
}

function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines[0]?.trim() !== "---") {
    return 0;
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") {
      return i + 1;
    }
  }
  return 0;
}

const NON_TASK_SECTIONS = new Set([
  "milestones",
  "decisions",
  "risks",
  "risk register",
  "issues",
  "change log",
  "changelog",
  "external links",
  "lab tests",
  "laboratory tests",
]);

function parseOptionalNonNegativeHours(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") {
    return null;
  }
  const cleaned = raw.trim().replace(/h$/i, "");
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

/**
 * Parses all tasks from a project Markdown document.
 * Recognizes standard Markdown checkboxes anywhere outside YAML frontmatter,
 * fenced code blocks, and dedicated non-task sections (`## Milestones`,
 * `## Decisions`, `## Risks`, `## Issues`, `## Change Log`).
 */
export function parseTasksFromMarkdown(
  projectId: string,
  content: string,
  defaultPriority = "medium",
): TaskRecord[] {
  const lines = content.split(/\r?\n/);
  const startLine = findFrontmatterEndLine(lines);
  const tasks: TaskRecord[] = [];

  let inCodeBlock = false;
  let inExcludedSection = false;
  let excludedHeadingLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";

    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!.trim().toLowerCase();
      if (NON_TASK_SECTIONS.has(headingText)) {
        inExcludedSection = true;
        excludedHeadingLevel = level;
      } else if (inExcludedSection && level <= excludedHeadingLevel) {
        inExcludedSection = false;
      }
      continue;
    }

    if (inExcludedSection) {
      continue;
    }

    const match = TASK_LINE_PATTERN.exec(line);
    if (!match) {
      continue;
    }

    const checkChar = match[2]!.toLowerCase();
    const rawRest = match[3]!;
    const emojiMeta = parseObsidianTasksEmoji(rawRest);
    const { cleanTitle, fields, relatedNotes } = parseInlineMetadata(
      emojiMeta.cleanedText,
    );

    if (cleanTitle.length === 0) {
      continue;
    }

    const rawId = fields.id;
    const hasExplicitId = isValidForgeId(rawId, "pft");
    const id = hasExplicitId
      ? rawId
      : deriveFallbackTaskId(projectId, i, cleanTitle);

    const rawStatus = fields.status?.toLowerCase();
    let status: TaskStatus;
    if (checkChar === "x") {
      status = "done";
    } else if (checkChar === "-") {
      status = "cancelled";
    } else if (isTaskStatus(rawStatus) && rawStatus !== "done") {
      status = rawStatus;
    } else if (checkChar === "/") {
      status = "in-progress";
    } else {
      status = "todo";
    }

    const priority =
      fields.priority?.trim() || emojiMeta.priority || defaultPriority;
    const startDate = isValidIsoDate(fields.start)
      ? fields.start.trim()
      : (emojiMeta.startDate ?? null);
    const dueDate = isValidIsoDate(fields.due)
      ? fields.due.trim()
      : (emojiMeta.dueDate ?? null);
    const completedDate = isValidIsoDate(fields.completed)
      ? fields.completed.trim()
      : (emojiMeta.completedDate ?? null);

    let progress = status === "done" ? 100 : 0;
    if (fields.progress !== undefined && fields.progress !== "") {
      const parsedProgress = Number(fields.progress);
      if (
        Number.isFinite(parsedProgress) &&
        parsedProgress >= 0 &&
        parsedProgress <= 100
      ) {
        progress = status === "done" ? 100 : Math.round(parsedProgress);
      }
    }

    const owner = fields.owner?.trim() ?? "";
    const description = fields.desc?.trim() ?? "";
    const dependencies = parseListField(fields.depends, /[,;\s]+/).filter(
      (dep) => isValidForgeId(dep, "pft") && dep !== id,
    );

    const rawParent = fields.parent?.trim();
    const parentTaskId =
      rawParent && isValidForgeId(rawParent, "pft") && rawParent !== id
        ? rawParent
        : null;
    const estimatedHours = parseOptionalNonNegativeHours(fields.est);
    const actualHours = parseOptionalNonNegativeHours(fields.actual);
    const baselineStartDate = isValidIsoDate(fields.bstart)
      ? fields.bstart.trim()
      : null;
    const baselineDueDate = isValidIsoDate(fields.bdue)
      ? fields.bdue.trim()
      : null;
    const recurrence =
      fields.repeat?.trim() || emojiMeta.recurrence || null;
    const startedDate = isValidIsoDate(fields.started)
      ? fields.started.trim()
      : null;
    const cost = parseOptionalNonNegativeHours(fields.cost);
    const actualCost = parseOptionalNonNegativeHours(fields.actual_cost);

    const rawCategory = (fields.category ?? "").trim().toLowerCase();
    const category: TaskCategory = (
      TASK_CATEGORIES as readonly string[]
    ).includes(rawCategory)
      ? (rawCategory as TaskCategory)
      : "task";

    tasks.push({
      id,
      projectId,
      title: cleanTitle,
      description,
      status,
      category,
      priority,
      startDate,
      dueDate,
      completedDate,
      progress,
      owner,
      dependencies,
      relatedNotes,
      parentTaskId,
      estimatedHours,
      actualHours,
      baselineStartDate,
      baselineDueDate,
      recurrence,
      startedDate,
      cost,
      actualCost,
      storageMode: "inline",
      lineIndex: i,
      hasExplicitId,
    });
  }

  return tasks;
}

/**
 * Parses all milestones under any `## Milestones` heading (case-insensitive)
 * inside a project Markdown document.
 */
export function parseMilestonesFromMarkdown(
  projectId: string,
  content: string,
): MilestoneRecord[] {
  const lines = content.split(/\r?\n/);
  const startLine = findFrontmatterEndLine(lines);
  const milestones: MilestoneRecord[] = [];

  let inCodeBlock = false;
  let inMilestonesSection = false;
  let milestoneHeadingLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";

    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!.trim().toLowerCase();
      if (headingText === "milestones") {
        inMilestonesSection = true;
        milestoneHeadingLevel = level;
      } else if (inMilestonesSection && level <= milestoneHeadingLevel) {
        inMilestonesSection = false;
      }
      continue;
    }

    if (!inMilestonesSection) {
      continue;
    }

    let checkChar: string | null = null;
    let rawRest: string | null = null;

    const checkboxMatch = MILESTONE_CHECKBOX_PATTERN.exec(line);
    if (checkboxMatch) {
      checkChar = checkboxMatch[2]!.toLowerCase();
      rawRest = checkboxMatch[3]!;
    } else {
      const bulletMatch = MILESTONE_BULLET_PATTERN.exec(line);
      if (bulletMatch) {
        rawRest = bulletMatch[2]!;
      }
    }

    if (rawRest === null) {
      continue;
    }

    const { cleanTitle, fields, relatedNotes } = parseInlineMetadata(rawRest);
    if (cleanTitle.length === 0) {
      continue;
    }

    const rawId = fields.id;
    const hasExplicitId = isValidForgeId(rawId, "pfm");
    const id = hasExplicitId
      ? rawId
      : deriveFallbackMilestoneId(projectId, i, cleanTitle);

    const rawStatus = fields.status?.toLowerCase();
    let status: MilestoneStatus;
    if (checkChar === "x") {
      status = "achieved";
    } else if (isMilestoneStatus(rawStatus) && rawStatus !== "achieved") {
      status = rawStatus;
    } else if (checkChar === null && isMilestoneStatus(rawStatus)) {
      status = rawStatus;
    } else if (checkChar === "/") {
      status = "in-progress";
    } else {
      status = "planned";
    }

    const plannedDate = isValidIsoDate(fields.planned)
      ? fields.planned.trim()
      : null;
    const actualDate = isValidIsoDate(fields.actual)
      ? fields.actual.trim()
      : null;
    const deliverables = parseListField(fields.deliverables, /[;]+/);

    milestones.push({
      id,
      projectId,
      title: cleanTitle,
      status,
      plannedDate,
      actualDate,
      deliverables,
      relatedNotes,
      lineIndex: i,
      hasExplicitId,
    });
  }

  return milestones;
}

/**
 * Serializes a `TaskRecord` into a clean, Dataview-compatible Markdown checklist
 * line preserving standard Obsidian syntax.
 */
export function serializeTaskLine(
  task: Omit<TaskRecord, "lineIndex" | "hasExplicitId">,
): string {
  const checkbox =
    task.status === "done" ? "x" : task.status === "cancelled" ? "-" : " ";
  const safeTitle = sanitizeMarkdownInlineTitle(task.title);
  const parts: string[] = [`- [${checkbox}] ${safeTitle}`];

  parts.push(`[id:: ${task.id}]`);
  if (task.status !== "todo" && task.status !== "done") {
    parts.push(`[status:: ${task.status}]`);
  }
  if (task.category && task.category !== "task") {
    parts.push(`[category:: ${task.category}]`);
  }
  if (task.priority.trim().length > 0) {
    parts.push(`[priority:: ${sanitizeInlineValue(task.priority)}]`);
  }
  if (task.startDate) {
    parts.push(`[start:: ${task.startDate}]`);
  }
  if (task.dueDate) {
    parts.push(`[due:: ${task.dueDate}]`);
  }
  if (task.completedDate) {
    parts.push(`[completed:: ${task.completedDate}]`);
  }
  if (task.progress > 0 && task.status !== "done") {
    parts.push(`[progress:: ${Math.round(task.progress)}]`);
  }
  if (task.owner.trim().length > 0) {
    parts.push(`[owner:: ${sanitizeInlineValue(task.owner)}]`);
  }
  if (task.dependencies.length > 0) {
    parts.push(`[depends:: ${task.dependencies.join(", ")}]`);
  }
  if (task.parentTaskId && isValidForgeId(task.parentTaskId, "pft")) {
    parts.push(`[parent:: ${task.parentTaskId}]`);
  }
  if (
    task.estimatedHours !== undefined &&
    task.estimatedHours !== null &&
    Number.isFinite(task.estimatedHours) &&
    task.estimatedHours >= 0
  ) {
    parts.push(`[est:: ${Math.round(task.estimatedHours * 100) / 100}]`);
  }
  if (
    task.actualHours !== undefined &&
    task.actualHours !== null &&
    Number.isFinite(task.actualHours) &&
    task.actualHours >= 0
  ) {
    parts.push(`[actual:: ${Math.round(task.actualHours * 100) / 100}]`);
  }
  if (task.baselineStartDate && isValidIsoDate(task.baselineStartDate)) {
    parts.push(`[bstart:: ${task.baselineStartDate}]`);
  }
  if (task.baselineDueDate && isValidIsoDate(task.baselineDueDate)) {
    parts.push(`[bdue:: ${task.baselineDueDate}]`);
  }
  if (task.recurrence && task.recurrence.trim().length > 0) {
    parts.push(`[repeat:: ${sanitizeInlineValue(task.recurrence)}]`);
  }
  if (task.startedDate && isValidIsoDate(task.startedDate)) {
    parts.push(`[started:: ${task.startedDate}]`);
  }
  if (
    task.cost !== undefined &&
    task.cost !== null &&
    Number.isFinite(task.cost) &&
    task.cost >= 0
  ) {
    parts.push(`[cost:: ${Math.round(task.cost * 100) / 100}]`);
  }
  if (
    task.actualCost !== undefined &&
    task.actualCost !== null &&
    Number.isFinite(task.actualCost) &&
    task.actualCost >= 0
  ) {
    parts.push(`[actual_cost:: ${Math.round(task.actualCost * 100) / 100}]`);
  }
  if (task.description.trim().length > 0) {
    parts.push(`[desc:: ${sanitizeInlineValue(task.description)}]`);
  }
  for (const note of task.relatedNotes) {
    const cleaned = note.trim().replace(/^\[\[|\]\]$/g, "");
    if (cleaned.length > 0) {
      parts.push(`[[${cleaned}]]`);
    }
  }

  return parts.join(" ");
}

/**
 * Checks whether setting `candidateParentId` as the parent of `taskId`
 * would form a cycle in the WBS task hierarchy.
 */
export function wouldCreateParentCycle(
  existingTasks: readonly TaskRecord[],
  taskId: string,
  candidateParentId: string | null | undefined,
): boolean {
  if (!candidateParentId) {
    return false;
  }
  if (candidateParentId === taskId) {
    return true;
  }
  const parentMap = new Map<string, string | null>();
  for (const t of existingTasks) {
    parentMap.set(t.id, t.parentTaskId ?? null);
  }
  parentMap.set(taskId, candidateParentId);

  let cursor: string | null = candidateParentId;
  const visited = new Set<string>([taskId]);
  while (cursor) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);
    cursor = parentMap.get(cursor) ?? null;
  }
  return false;
}

/**
 * Serializes a `MilestoneRecord` into a clean Markdown checklist line for the
 * `## Milestones` section.
 */
export function serializeMilestoneLine(
  milestone: Omit<MilestoneRecord, "lineIndex" | "hasExplicitId">,
): string {
  const checkbox = milestone.status === "achieved" ? "x" : " ";
  const safeTitle = sanitizeMarkdownInlineTitle(milestone.title);
  const parts: string[] = [`- [${checkbox}] ${safeTitle}`];

  parts.push(`[id:: ${milestone.id}]`);
  if (milestone.status !== "planned" && milestone.status !== "achieved") {
    parts.push(`[status:: ${milestone.status}]`);
  }
  if (milestone.plannedDate) {
    parts.push(`[planned:: ${milestone.plannedDate}]`);
  }
  if (milestone.actualDate) {
    parts.push(`[actual:: ${milestone.actualDate}]`);
  }
  if (milestone.deliverables.length > 0) {
    const sanitized = milestone.deliverables
      .map(sanitizeInlineValue)
      .filter(Boolean);
    if (sanitized.length > 0) {
      parts.push(`[deliverables:: ${sanitized.join("; ")}]`);
    }
  }
  for (const note of milestone.relatedNotes) {
    const cleaned = note.trim().replace(/^\[\[|\]\]$/g, "");
    if (cleaned.length > 0) {
      parts.push(`[[${cleaned}]]`);
    }
  }

  return parts.join(" ");
}

function findLineByExplicitId(lines: readonly string[], id: string): number {
  return findSafeLineByExplicitId(lines, id);
}

function findSectionInsertIndex(
  lines: readonly string[],
  sectionName: string,
): { found: boolean; insertIndex: number } {
  const startLine = findFrontmatterEndLine(lines);
  let inCodeBlock = false;
  let headingIndex = -1;
  let headingLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;

    const level = match[1]!.length;
    const text = match[2]!.trim().toLowerCase();

    if (headingIndex === -1) {
      if (text === sectionName.toLowerCase()) {
        headingIndex = i;
        headingLevel = level;
      }
    } else if (level <= headingLevel) {
      // Insert just before trailing blank lines preceding the next heading
      let idx = i;
      while (idx > headingIndex + 1 && (lines[idx - 1]?.trim() ?? "") === "") {
        idx--;
      }
      return { found: true, insertIndex: idx };
    }
  }

  if (headingIndex !== -1) {
    let idx = lines.length;
    while (idx > headingIndex + 1 && (lines[idx - 1]?.trim() ?? "") === "") {
      idx--;
    }
    return { found: true, insertIndex: idx };
  }

  return { found: false, insertIndex: lines.length };
}

/**
 * Inserts or updates a task line inside a project Markdown note while preserving
 * YAML frontmatter and all unrelated lines verbatim.
 */
export function upsertTaskInMarkdown(
  content: string,
  task: Omit<TaskRecord, "lineIndex" | "hasExplicitId">,
  fallbackLineIndex?: number,
): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const serialized = serializeTaskLine(task);

  let targetIndex = findLineByExplicitId(lines, task.id);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    TASK_LINE_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex !== -1) {
    const indent = /^(\s*)/.exec(lines[targetIndex] ?? "")?.[1] ?? "";
    lines[targetIndex] = `${indent}${serialized}`;
    return lines.join(newline);
  }

  const section = findSectionInsertIndex(lines, "tasks");
  if (section.found) {
    // Replace empty placeholder checkbox `- [ ]` if it is the only line under `## Tasks`
    if (
      section.insertIndex > 0 &&
      /^\s*[-*+]\s+\[\s\]\s*$/.test(lines[section.insertIndex - 1] ?? "")
    ) {
      lines[section.insertIndex - 1] = serialized;
    } else {
      lines.splice(section.insertIndex, 0, serialized);
    }
    return lines.join(newline);
  }

  // Append a new `## Tasks` section cleanly at the bottom
  const trimmedEnd = content.replace(/\s+$/, "");
  const prefix =
    trimmedEnd.length > 0 ? `${trimmedEnd}${newline}${newline}` : "";
  return `${prefix}## Tasks${newline}${newline}${serialized}${newline}`;
}

/**
 * Deletes a task line cleanly from Markdown and strips dangling dependency
 * references to the deleted task ID from remaining tasks in the same note.
 */
export function deleteTaskFromMarkdown(
  content: string,
  taskId: string,
  fallbackLineIndex?: number,
): { content: string; deleted: boolean } {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  let targetIndex = findLineByExplicitId(lines, taskId);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    TASK_LINE_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIndex, 1);

  // Clean up dangling dependency and WBS parent references to `taskId` only on
  // actual task lines outside frontmatter and fenced code blocks, preserving
  // leading indentation on subtasks.
  const ignored = buildIgnoredLineMask(lines);
  const dependsPattern = /\[depends::\s*([^\]]+)\]/gi;
  const parentPattern = new RegExp(
    `\\[parent::\\s*${taskId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]`,
    "gi",
  );
  for (let i = 0; i < lines.length; i++) {
    if (ignored[i]) continue;
    const line = lines[i] ?? "";
    if (!TASK_LINE_PATTERN.test(line) || !line.includes(taskId)) continue;
    const indent = getLineIndent(line);
    const body = line.slice(indent.length);
    const cleanedBody = body
      .replace(dependsPattern, (_match, depsRaw: string) => {
        const remaining = parseListField(depsRaw, /[,;\s]+/).filter(
          (dep) => dep !== taskId,
        );
        return remaining.length > 0
          ? `[depends:: ${remaining.join(", ")}]`
          : "";
      })
      .replace(parentPattern, "")
      .replace(/\s{2,}/g, " ")
      .trimEnd();
    lines[i] = `${indent}${cleanedBody}`;
  }

  return { content: lines.join(newline), deleted: true };
}

/**
 * Inserts or updates a milestone line inside the `## Milestones` section of a
 * project Markdown note while preserving all other content verbatim.
 */
export function upsertMilestoneInMarkdown(
  content: string,
  milestone: Omit<MilestoneRecord, "lineIndex" | "hasExplicitId">,
  fallbackLineIndex?: number,
): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const serialized = serializeMilestoneLine(milestone);

  let targetIndex = findLineByExplicitId(lines, milestone.id);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    (MILESTONE_CHECKBOX_PATTERN.test(lines[fallbackLineIndex] ?? "") ||
      MILESTONE_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? ""))
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex !== -1) {
    const indent = /^(\s*)/.exec(lines[targetIndex] ?? "")?.[1] ?? "";
    lines[targetIndex] = `${indent}${serialized}`;
    return lines.join(newline);
  }

  const section = findSectionInsertIndex(lines, "milestones");
  if (section.found) {
    lines.splice(section.insertIndex, 0, serialized);
    return lines.join(newline);
  }

  const trimmedEnd = content.replace(/\s+$/, "");
  const prefix =
    trimmedEnd.length > 0 ? `${trimmedEnd}${newline}${newline}` : "";
  return `${prefix}## Milestones${newline}${newline}${serialized}${newline}`;
}

/**
 * Deletes a milestone line cleanly from a project Markdown note without
 * disturbing any other sections or YAML frontmatter.
 */
export function deleteMilestoneFromMarkdown(
  content: string,
  milestoneId: string,
  fallbackLineIndex?: number,
): { content: string; deleted: boolean } {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  let targetIndex = findLineByExplicitId(lines, milestoneId);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    (MILESTONE_CHECKBOX_PATTERN.test(lines[fallbackLineIndex] ?? "") ||
      MILESTONE_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? ""))
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIndex, 1);
  return { content: lines.join(newline), deleted: true };
}

/**
 * Pure DAG cycle detector for task dependencies.
 * Returns `true` if setting `taskId`'s dependencies to `nextDependencies`
 * would introduce a self-loop or circular dependency chain.
 */
export function wouldCreateDependencyCycle(
  tasks: readonly Pick<TaskRecord, "id" | "dependencies">[],
  taskId: string,
  nextDependencies: readonly string[],
): boolean {
  if (nextDependencies.includes(taskId)) {
    return true;
  }

  const adjacency = new Map<string, readonly string[]>();
  for (const task of tasks) {
    adjacency.set(task.id, task.dependencies);
  }
  adjacency.set(taskId, nextDependencies);

  // Check whether `taskId` is reachable starting from any of `nextDependencies`
  const visited = new Set<string>();
  const stack = [...nextDependencies];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const neighbors = adjacency.get(current);
    if (neighbors) {
      for (const next of neighbors) {
        if (!visited.has(next)) {
          stack.push(next);
        }
      }
    }
  }

  return false;
}

/**
 * Checks whether an open task's due date is strictly before `todayIso`.
 */
export function isTaskOverdue(
  task: Pick<TaskRecord, "status" | "dueDate">,
  todayIso: string = formatLocalDateToIso(new Date()),
): boolean {
  if (task.status === "done" || task.status === "cancelled") {
    return false;
  }
  if (!task.dueDate || !isValidIsoDate(task.dueDate)) {
    return false;
  }
  return compareIsoDates(task.dueDate, todayIso) < 0;
}

/**
 * Consistent progress calculation policy:
 * - If project frontmatter has an explicit manual `progress` (0..100), that
 *   manual override takes precedence (`mode: "manual"`).
 * - Otherwise (`mode: "auto"`), project progress is the rounded mean of task
 *   progress across all non-cancelled tasks (`done` = 100%, others = task.progress).
 */
export function computeProjectProgressSummary(
  project: Pick<ProjectRecord, "progress">,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  todayIso: string = formatLocalDateToIso(new Date()),
): ProjectProgressSummary {
  const nonCancelled = tasks.filter((t) => t.status !== "cancelled");
  const completedTasks = tasks.filter((t) => t.status === "done").length;
  const inProgressTasks = tasks.filter(
    (t) => t.status === "in-progress",
  ).length;
  const blockedTasks = tasks.filter((t) => t.status === "blocked").length;
  const overdueTasks = tasks.filter((t) => isTaskOverdue(t, todayIso)).length;

  let autoProgress: number | null = null;
  if (nonCancelled.length > 0) {
    const sum = nonCancelled.reduce((acc, task) => {
      const effectiveTaskProgress =
        task.status === "done"
          ? 100
          : Math.max(0, Math.min(100, task.progress));
      return acc + effectiveTaskProgress;
    }, 0);
    autoProgress = Math.round(sum / nonCancelled.length);
  }

  const manualProgress = project.progress;
  const mode = manualProgress !== null ? "manual" : "auto";
  const effectiveProgress =
    manualProgress !== null ? manualProgress : autoProgress;

  const achievedMilestones = milestones.filter(
    (m) => m.status === "achieved",
  ).length;
  const missedMilestones = milestones.filter(
    (m) => m.status === "missed",
  ).length;

  return {
    effectiveProgress,
    autoProgress,
    manualProgress,
    mode,
    totalTasks: tasks.length,
    activeTasks: nonCancelled.length,
    completedTasks,
    inProgressTasks,
    blockedTasks,
    overdueTasks,
    totalMilestones: milestones.length,
    achievedMilestones,
    missedMilestones,
  };
}

/**
 * Pure search, filter, and sort pipeline for tasks.
 */
export function filterAndSortTasks(
  tasks: readonly TaskRecord[],
  filter: TaskFilter = {},
  sort: TaskSortOptions = { field: "dueDate", direction: "asc" },
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
  todayIso: string = formatLocalDateToIso(new Date()),
): TaskRecord[] {
  const search = filter.search?.trim().toLowerCase() ?? "";
  const projectId = filter.projectId?.trim() ?? "";
  const statusFilter = filter.status?.trim() ?? "";
  const categoryFilter = filter.category?.trim().toLowerCase() ?? "";
  const priorityFilter = filter.priority?.trim() ?? "";
  const ownerFilter = filter.owner?.trim().toLowerCase() ?? "";

  const filtered = tasks.filter((task) => {
    if (projectId && projectId !== "all" && task.projectId !== projectId) {
      return false;
    }
    if (
      statusFilter &&
      statusFilter !== "all" &&
      task.status.toLowerCase() !== statusFilter.toLowerCase()
    ) {
      return false;
    }
    if (
      categoryFilter &&
      categoryFilter !== "all" &&
      (task.category ?? "task").toLowerCase() !== categoryFilter
    ) {
      return false;
    }
    if (
      priorityFilter &&
      priorityFilter !== "all" &&
      task.priority.toLowerCase() !== priorityFilter.toLowerCase()
    ) {
      return false;
    }
    if (ownerFilter && !task.owner.toLowerCase().includes(ownerFilter)) {
      return false;
    }
    if (filter.overdueOnly && !isTaskOverdue(task, todayIso)) {
      return false;
    }
    if (search) {
      const haystack = [
        task.title,
        task.description,
        task.id,
        task.owner,
        task.status,
        task.priority,
        ...task.relatedNotes,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(search)) {
        return false;
      }
    }
    return true;
  });

  const multiplier = sort.direction === "desc" ? -1 : 1;

  return [...filtered].sort((a, b) => {
    let comparison = 0;

    switch (sort.field) {
      case "dueDate":
        comparison = compareNullableIsoDates(a.dueDate, b.dueDate);
        break;
      case "startDate":
        comparison = compareNullableIsoDates(a.startDate, b.startDate);
        break;
      case "priority": {
        const idxA = priorityOrder.indexOf(a.priority);
        const idxB = priorityOrder.indexOf(b.priority);
        comparison =
          idxA !== -1 && idxB !== -1
            ? idxA - idxB
            : a.priority.localeCompare(b.priority);
        break;
      }
      case "status":
        comparison =
          TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status);
        break;
      case "progress":
        comparison = a.progress - b.progress;
        break;
      case "title":
        comparison = a.title.localeCompare(b.title, undefined, {
          sensitivity: "base",
        });
        break;
    }

    if (comparison === 0) {
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    }
    return comparison * multiplier;
  });
}

/**
 * Groups an already-filtered/sorted list of tasks by status, priority, owner,
 * or parent project.
 */
export function groupTasks(
  tasks: readonly TaskRecord[],
  groupBy: TaskGroupBy,
  projectNameById: ReadonlyMap<string, string> = new Map(),
): TaskGroup[] {
  if (groupBy === "none") {
    return [{ key: "all", label: "All tasks", tasks: [...tasks] }];
  }

  const buckets = new Map<string, TaskGroup>();

  for (const task of tasks) {
    let key: string;
    let label: string;

    switch (groupBy) {
      case "status":
        key = task.status;
        label = task.status;
        break;
      case "priority":
        key = task.priority || "unspecified";
        label = task.priority || "Unspecified";
        break;
      case "owner":
        key = task.owner || "__unassigned";
        label = task.owner || "Unassigned";
        break;
      case "project":
        key = task.projectId;
        label = projectNameById.get(task.projectId) ?? task.projectId;
        break;
    }

    let group = buckets.get(key);
    if (!group) {
      group = { key, label, tasks: [] };
      buckets.set(key, group);
    }
    group.tasks.push(task);
  }

  return [...buckets.values()];
}

/**
 * Pure filter and chronological sort for milestones (earliest planned date first).
 */
export function filterAndSortMilestones(
  milestones: readonly MilestoneRecord[],
  filter: MilestoneFilter = {},
): MilestoneRecord[] {
  const search = filter.search?.trim().toLowerCase() ?? "";
  const projectId = filter.projectId?.trim() ?? "";
  const statusFilter = filter.status?.trim() ?? "";

  const filtered = milestones.filter((m) => {
    if (projectId && projectId !== "all" && m.projectId !== projectId) {
      return false;
    }
    if (
      statusFilter &&
      statusFilter !== "all" &&
      m.status.toLowerCase() !== statusFilter.toLowerCase()
    ) {
      return false;
    }
    if (search) {
      const haystack = [
        m.title,
        m.id,
        m.status,
        ...m.deliverables,
        ...m.relatedNotes,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(search)) {
        return false;
      }
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const cmp = compareNullableIsoDates(a.plannedDate, b.plannedDate);
    if (cmp !== 0) return cmp;
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}

function compareNullableIsoDates(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareIsoDates(a, b);
}
