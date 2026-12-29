import type {
  MilestoneSummary,
  ProjectFilter,
  ProjectForgeSettings,
  ProjectRecord,
  ProjectSortOptions,
  PropertyMapping,
  TaskSummary,
} from "../models/types";
import {
  compareIsoDates,
  formatUtcDateToIso,
  isValidIsoDate,
} from "../utils/dates";
import { isValidForgeId } from "../utils/identifiers";
import { normalizeFolderPath } from "../utils/validation";

/**
 * Returns the normalized vault-relative parent folder of a file path.
 * Root-level files return `""`.
 */
export function getParentFolder(filePath: string): string {
  const normalized = normalizeFolderPath(filePath);
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash === -1) {
    return "";
  }
  return normalized.slice(0, lastSlash);
}

/**
 * Checks whether `filePath` resides inside `folderPath` (or is equal to it).
 */
function isInsideFolder(filePath: string, folderPath: string): boolean {
  const normalizedFile = normalizeFolderPath(filePath);
  const normalizedFolder = normalizeFolderPath(folderPath);
  if (normalizedFolder.length === 0) {
    return true;
  }
  return (
    normalizedFile === normalizedFolder ||
    normalizedFile.startsWith(`${normalizedFolder}/`)
  );
}

/**
 * Determines whether a Markdown file path falls within the user's configured
 * `managedFolders` and outside `excludedFolders`.
 */
export function isPathInScope(
  filePath: string,
  managedFolders: readonly string[],
  excludedFolders: readonly string[],
): boolean {
  for (const excluded of excludedFolders) {
    if (excluded.length > 0 && isInsideFolder(filePath, excluded)) {
      return false;
    }
  }

  if (managedFolders.length === 0) {
    return true;
  }

  return managedFolders.some(
    (managed) => managed.length > 0 && isInsideFolder(filePath, managed),
  );
}

/**
 * Determines whether a YAML frontmatter record identifies a Project Forge note.
 * Matches if:
 * 1. The mapped `type` property equals `settings.projectTypeValue` (case-insensitive), OR
 * 2. The mapped `id` property is a valid `pf-*` Project Forge project identifier.
 */
export function isProjectFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
  settings: Pick<ProjectForgeSettings, "propertyMapping" | "projectTypeValue">,
): boolean {
  if (!frontmatter) {
    return false;
  }

  const rawType = frontmatter[settings.propertyMapping.type];
  if (
    typeof rawType === "string" &&
    rawType.trim().toLowerCase() ===
      settings.projectTypeValue.trim().toLowerCase()
  ) {
    return true;
  }

  const rawId = frontmatter[settings.propertyMapping.id];
  if (isValidForgeId(rawId, "pf")) {
    return true;
  }

  return false;
}

/**
 * Coerces a YAML frontmatter date value (ISO string or JS Date from YAML parser)
 * to a canonical `YYYY-MM-DD` string, or `null` if absent/invalid.
 */
export function coerceFrontmatterDate(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return isValidIsoDate(trimmed) ? trimmed : null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // YAML parsers construct unquoted YYYY-MM-DD dates at UTC midnight;
    // using UTC getters avoids off-by-one shifts in UTC-negative timezones.
    return formatUtcDateToIso(value);
  }
  return null;
}

/**
 * Coerces YAML frontmatter `tags` (string, array of strings, or null) into a
 * clean, deduplicated tag list without leading `#`.
 */
export function coerceFrontmatterTags(value: unknown): string[] {
  const rawList: string[] = [];
  if (typeof value === "string") {
    rawList.push(...value.split(/[,\s]+/));
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string") {
        rawList.push(item);
      }
    }
  }

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of rawList) {
    const cleaned = raw.trim().replace(/^#+/, "");
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      tags.push(cleaned);
    }
  }
  return tags;
}

/**
 * Generates a deterministic, ephemeral in-memory ID for legacy project notes
 * that have `type: project` but do not yet have a persisted `project_forge_id`.
 * Never written to disk until the user explicitly edits the project.
 */
export function deriveFallbackProjectId(filePath: string): string {
  let hash = 2166136261;
  for (let i = 0; i < filePath.length; i++) {
    hash ^= filePath.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
  return `pf-${suffix}`;
}

export interface ProjectParseExtras {
  modifiedAt?: number;
  taskSummary?: TaskSummary;
  milestoneSummary?: MilestoneSummary;
  relatedNotePaths?: string[];
}

/**
 * Parses a recognized project note's YAML frontmatter into a canonical
 * `ProjectRecord`, preserving all unmapped user properties under `customProperties`.
 */
export function parseProjectFromFrontmatter(
  filePath: string,
  basename: string,
  frontmatter: Record<string, unknown> | null | undefined,
  settings: ProjectForgeSettings,
  extras: ProjectParseExtras = {},
): ProjectRecord | null {
  if (!frontmatter || !isProjectFrontmatter(frontmatter, settings)) {
    return null;
  }

  const mapping = settings.propertyMapping;
  const rawId = frontmatter[mapping.id];
  const hasExplicitId = isValidForgeId(rawId, "pf");
  const id = hasExplicitId ? rawId : deriveFallbackProjectId(filePath);

  const rawName = frontmatter[mapping.name];
  const name =
    typeof rawName === "string" && rawName.trim().length > 0
      ? rawName.trim()
      : basename;

  const rawDescription = frontmatter[mapping.description];
  const description =
    typeof rawDescription === "string" ? rawDescription.trim() : "";

  const rawCategory = frontmatter[mapping.category];
  const category = typeof rawCategory === "string" ? rawCategory.trim() : "";

  const rawStatus = frontmatter[mapping.status];
  const status =
    typeof rawStatus === "string" && rawStatus.trim().length > 0
      ? rawStatus.trim()
      : settings.defaultStatus;

  const rawPriority = frontmatter[mapping.priority];
  const priority =
    typeof rawPriority === "string" && rawPriority.trim().length > 0
      ? rawPriority.trim()
      : settings.defaultPriority;

  const startDate = coerceFrontmatterDate(frontmatter[mapping.startDate]);
  const endDate = coerceFrontmatterDate(frontmatter[mapping.endDate]);

  const rawProgress = frontmatter[mapping.progress];
  let progress: number | null = null;
  if (
    typeof rawProgress === "number" &&
    Number.isFinite(rawProgress) &&
    rawProgress >= 0 &&
    rawProgress <= 100
  ) {
    progress = Math.round(rawProgress);
  } else if (typeof rawProgress === "string" && rawProgress.trim() !== "") {
    const parsedNum = Number(rawProgress);
    if (Number.isFinite(parsedNum) && parsedNum >= 0 && parsedNum <= 100) {
      progress = Math.round(parsedNum);
    }
  }

  const rawOwner = frontmatter[mapping.owner];
  const owner = typeof rawOwner === "string" ? rawOwner.trim() : "";

  const tags = coerceFrontmatterTags(frontmatter[mapping.tags]);

  const mappedKeys = new Set<string>(Object.values(mapping));
  const customProperties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) {
    if (!mappedKeys.has(key) && key !== "position") {
      customProperties[key] = value;
    }
  }

  const rawBudget = frontmatter.budget;
  let budget: number | null = null;
  if (typeof rawBudget === "number" && Number.isFinite(rawBudget) && rawBudget >= 0) {
    budget = Math.round(rawBudget * 100) / 100;
  } else if (typeof rawBudget === "string" && rawBudget.trim().length > 0) {
    const parsedBudget = Number(rawBudget.replace(/,/g, ""));
    if (Number.isFinite(parsedBudget) && parsedBudget >= 0) {
      budget = Math.round(parsedBudget * 100) / 100;
    }
  }
  const currency =
    typeof frontmatter.currency === "string" &&
    frontmatter.currency.trim().length > 0
      ? frontmatter.currency.trim()
      : settings.defaultCurrency;

  return {
    id,
    filePath: normalizeFolderPath(filePath),
    basename,
    folderPath: getParentFolder(filePath),
    name,
    description,
    category,
    status,
    priority,
    startDate,
    endDate,
    progress,
    progressMode: progress !== null ? "manual" : "auto",
    owner,
    tags,
    budget,
    currency,
    customProperties,
    modifiedAt: extras.modifiedAt ?? 0,
    hasExplicitId,
    taskSummary: extras.taskSummary ?? { total: 0, completed: 0, open: 0 },
    milestoneSummary: extras.milestoneSummary ?? {
      total: 0,
      achieved: 0,
      upcoming: 0,
    },
    relatedNotePaths: extras.relatedNotePaths ?? [],
  };
}

const NON_TASK_HEADINGS = new Set([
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

/**
 * Counts Markdown task checkboxes (`- [ ]` / `- [x]`) in note content,
 * ignoring fenced code blocks, YAML frontmatter, and non-task sections.
 */
export function extractTaskSummaryFromContent(content: string): TaskSummary {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const lines = body.split(/\r?\n/);

  let inCodeBlock = false;
  let inExcludedSection = false;
  let excludedHeadingLevel = 0;
  let total = 0;
  let completed = 0;

  for (const line of lines) {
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
      if (NON_TASK_HEADINGS.has(headingText)) {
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

    const taskMatch = /^\s*[-*+]\s+\[([ xX])\]\s+\S/.exec(line);
    if (taskMatch) {
      total += 1;
      if (taskMatch[1]!.toLowerCase() === "x") {
        completed += 1;
      }
    }
  }

  return { total, completed, open: total - completed };
}

/**
 * Counts milestone items under a `## Milestones` heading (case-insensitive).
 * Supports both checkboxes (`- [x]` achieved / `- [ ]` upcoming) and plain bullets.
 */
export function extractMilestoneSummaryFromContent(
  content: string,
): MilestoneSummary {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const lines = body.split(/\r?\n/);

  let inCodeBlock = false;
  let inMilestonesSection = false;
  let milestoneHeadingLevel = 0;
  let total = 0;
  let achieved = 0;

  for (const line of lines) {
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

    const checkboxMatch = /^\s*[-*+]\s+\[([ xX])\]\s+\S/.exec(line);
    if (checkboxMatch) {
      total += 1;
      if (checkboxMatch[1]!.toLowerCase() === "x") {
        achieved += 1;
      }
      continue;
    }

    const bulletMatch = /^\s*[-*+]\s+\S/.exec(line);
    if (bulletMatch) {
      total += 1;
    }
  }

  return { total, achieved, upcoming: total - achieved };
}

/**
 * Computes effective progress percentage (0–100) for display:
 * explicit frontmatter `progress` overrides derived task completion percentage.
 */
export function getEffectiveProgress(project: ProjectRecord): number | null {
  if (project.progress !== null) {
    return project.progress;
  }
  if (project.taskSummary.total > 0) {
    return Math.round(
      (project.taskSummary.completed / project.taskSummary.total) * 100,
    );
  }
  return null;
}

/**
 * Sanitizes a project name into a cross-platform-safe Markdown filename (without `.md`).
 */
export function sanitizeFileName(name: string): string {
  const sanitized = name
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+|\.+$/g, "")
    .trim();

  return sanitized.length > 0 ? sanitized : "Untitled Project";
}

function escapeYamlString(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ");
  return `"${escaped}"`;
}

export interface ProjectFrontmatterValues {
  type: string;
  id: string;
  name: string;
  description: string;
  category?: string;
  status: string;
  priority: string;
  startDate: string | null;
  endDate: string | null;
  progress: number | null;
  owner: string;
  tags: string[];
}

/**
 * Serializes YAML frontmatter + Markdown body for newly created project notes,
 * respecting the user's configured `PropertyMapping`.
 */
export function buildProjectNoteMarkdown(
  values: ProjectFrontmatterValues,
  mapping: PropertyMapping,
  body: string,
): string {
  const lines: string[] = ["---"];

  lines.push(`${mapping.type}: ${escapeYamlString(values.type)}`);
  lines.push(`${mapping.id}: ${escapeYamlString(values.id)}`);
  lines.push(`${mapping.name}: ${escapeYamlString(values.name)}`);
  if (values.description.trim().length > 0) {
    lines.push(
      `${mapping.description}: ${escapeYamlString(values.description.trim())}`,
    );
  }
  if (values.category && values.category.trim().length > 0) {
    lines.push(
      `${mapping.category}: ${escapeYamlString(values.category.trim())}`,
    );
  }
  lines.push(`${mapping.status}: ${escapeYamlString(values.status)}`);
  lines.push(`${mapping.priority}: ${escapeYamlString(values.priority)}`);

  if (values.startDate) {
    lines.push(`${mapping.startDate}: ${values.startDate}`);
  }
  if (values.endDate) {
    lines.push(`${mapping.endDate}: ${values.endDate}`);
  }
  if (values.progress !== null) {
    lines.push(`${mapping.progress}: ${Math.round(values.progress)}`);
  }

  lines.push(`${mapping.owner}: ${escapeYamlString(values.owner)}`);

  if (values.tags.length > 0) {
    lines.push(`${mapping.tags}:`);
    for (const tag of values.tags) {
      lines.push(`  - ${escapeYamlString(tag)}`);
    }
  } else {
    lines.push(`${mapping.tags}: []`);
  }

  lines.push("---", "");
  return `${lines.join("\n")}${body}`;
}

/**
 * Pure search, filter, and sort pipeline for Project Explorer & Portfolio lists.
 */
export function filterAndSortProjects(
  projects: readonly ProjectRecord[],
  filter: ProjectFilter = {},
  sort: ProjectSortOptions = { field: "name", direction: "asc" },
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
  statusOrder: readonly string[] = [
    "planned",
    "active",
    "on-hold",
    "completed",
    "archived",
  ],
): ProjectRecord[] {
  const search = filter.search?.trim().toLowerCase() ?? "";
  const statusFilter = filter.status?.trim() ?? "";
  const priorityFilter = filter.priority?.trim() ?? "";
  const categoryFilter = filter.category?.trim() ?? "";
  const tagFilter = filter.tag?.trim().toLowerCase() ?? "";
  const ownerFilter = filter.owner?.trim().toLowerCase() ?? "";

  const filtered = projects.filter((project) => {
    if (statusFilter && statusFilter !== "all") {
      if (project.status.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
    }

    if (priorityFilter && priorityFilter !== "all") {
      if (project.priority.toLowerCase() !== priorityFilter.toLowerCase()) {
        return false;
      }
    }

    if (categoryFilter && categoryFilter !== "all") {
      if (categoryFilter === "__uncategorized__") {
        if (project.category.trim().length > 0) {
          return false;
        }
      } else if (
        project.category.toLowerCase() !== categoryFilter.toLowerCase()
      ) {
        return false;
      }
    }

    if (tagFilter) {
      const hasTag = project.tags.some(
        (tag) => tag.toLowerCase() === tagFilter,
      );
      if (!hasTag) {
        return false;
      }
    }

    if (ownerFilter) {
      if (!project.owner.toLowerCase().includes(ownerFilter)) {
        return false;
      }
    }

    if (search) {
      const haystack = [
        project.name,
        project.description,
        project.category,
        project.id,
        project.owner,
        project.status,
        project.priority,
        project.filePath,
        ...project.tags,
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
      case "name":
        comparison = a.name.localeCompare(b.name, undefined, {
          sensitivity: "base",
        });
        break;
      case "category": {
        const catA = a.category || "\uffff";
        const catB = b.category || "\uffff";
        comparison = catA.localeCompare(catB, undefined, {
          sensitivity: "base",
        });
        break;
      }
      case "status": {
        const idxA = statusOrder.indexOf(a.status);
        const idxB = statusOrder.indexOf(b.status);
        comparison =
          idxA !== -1 && idxB !== -1
            ? idxA - idxB
            : a.status.localeCompare(b.status);
        break;
      }
      case "priority": {
        const idxA = priorityOrder.indexOf(a.priority);
        const idxB = priorityOrder.indexOf(b.priority);
        comparison =
          idxA !== -1 && idxB !== -1
            ? idxA - idxB
            : a.priority.localeCompare(b.priority);
        break;
      }
      case "startDate":
        comparison = compareNullableDates(a.startDate, b.startDate);
        break;
      case "endDate":
        comparison = compareNullableDates(a.endDate, b.endDate);
        break;
      case "progress": {
        const progA = getEffectiveProgress(a) ?? -1;
        const progB = getEffectiveProgress(b) ?? -1;
        comparison = progA - progB;
        break;
      }
      case "updated":
        comparison = a.modifiedAt - b.modifiedAt;
        break;
    }

    if (comparison === 0) {
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    }
    return comparison * multiplier;
  });
}

function compareNullableDates(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareIsoDates(a, b);
}
