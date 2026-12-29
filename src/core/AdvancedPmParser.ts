import {
  CHANGE_LOG_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  RISK_IMPACTS,
  RISK_PROBABILITIES,
  RISK_STATUSES,
  type ChangeLogCategory,
  type ChangeLogEntry,
  type IssueRecord,
  type IssueSeverity,
  type IssueStatus,
  type RiskImpact,
  type RiskProbability,
  type RiskRecord,
  type RiskStatus,
} from "../models/types";
import { isValidIsoDate } from "../utils/dates";
import { isValidForgeId } from "../utils/identifiers";
import {
  buildIgnoredLineMask,
  findSafeLineByExplicitId,
  getLineIndent,
} from "./MarkdownSectionUtils";
import {
  parseTasksFromMarkdown,
  serializeTaskLine,
} from "./TaskMilestoneParser";

const INLINE_FIELD_PATTERN = /\[([a-z_]+)::\s*([^\]]*)\]/gi;
const CHECKBOX_LINE_PATTERN = /^(\s*[-*+]\s+\[([ xX\-/])\])\s+(.+)$/;
const BULLET_LINE_PATTERN = /^(\s*[-*+])\s+(.+)$/;

function hashToSuffix(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
}

function sanitizeInlineValue(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]]/g, "")
    .trim();
}

function parseInlineMetadata(rawText: string): {
  cleanText: string;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = {};
  const withoutFields = rawText.replace(
    INLINE_FIELD_PATTERN,
    (_match, key: string, value: string) => {
      fields[key.trim().toLowerCase()] = value.trim();
      return " ";
    },
  );
  return {
    cleanText: withoutFields.replace(/\s+/g, " ").trim(),
    fields,
  };
}

function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines[0]?.trim() !== "---") return 0;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") return i + 1;
  }
  return 0;
}

function findLineByExplicitId(lines: readonly string[], id: string): number {
  return findSafeLineByExplicitId(lines, id);
}

function findSectionInsertIndex(
  lines: readonly string[],
  sectionAliases: readonly string[],
): { found: boolean; insertIndex: number } {
  const startLine = findFrontmatterEndLine(lines);
  const aliasSet = new Set(sectionAliases.map((s) => s.toLowerCase()));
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

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!headingMatch) continue;
    const level = headingMatch[1]!.length;
    const text = headingMatch[2]!.trim().toLowerCase();

    if (headingIndex === -1) {
      if (aliasSet.has(text)) {
        headingIndex = i;
        headingLevel = level;
      }
    } else if (level <= headingLevel) {
      let insertAt = i;
      while (
        insertAt > headingIndex + 1 &&
        lines[insertAt - 1]?.trim() === ""
      ) {
        insertAt -= 1;
      }
      return { found: true, insertIndex: insertAt };
    }
  }

  if (headingIndex !== -1) {
    let insertAt = lines.length;
    while (insertAt > headingIndex + 1 && lines[insertAt - 1]?.trim() === "") {
      insertAt -= 1;
    }
    return { found: true, insertIndex: insertAt };
  }

  return { found: false, insertIndex: lines.length };
}

function upsertLineInSection(
  content: string,
  sectionHeading: string,
  sectionAliases: readonly string[],
  serializedLine: string,
  id: string,
  existingLineIndex?: number,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  const ignored = buildIgnoredLineMask(lines);
  let targetIdx = findLineByExplicitId(lines, id);
  if (
    targetIdx === -1 &&
    existingLineIndex !== undefined &&
    existingLineIndex >= 0 &&
    existingLineIndex < lines.length &&
    !ignored[existingLineIndex] &&
    (CHECKBOX_LINE_PATTERN.test(lines[existingLineIndex] ?? "") ||
      BULLET_LINE_PATTERN.test(lines[existingLineIndex] ?? ""))
  ) {
    targetIdx = existingLineIndex;
  }

  if (targetIdx !== -1) {
    const indent = getLineIndent(lines[targetIdx] ?? "");
    lines[targetIdx] = `${indent}${serializedLine}`;
    return lines.join(eol);
  }

  const { found, insertIndex } = findSectionInsertIndex(lines, sectionAliases);
  if (found) {
    lines.splice(insertIndex, 0, serializedLine);
    return lines.join(eol);
  }

  while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") {
    lines.pop();
  }
  lines.push("", `## ${sectionHeading}`, "", serializedLine, "");
  return lines.join(eol);
}

function deleteLineById(
  content: string,
  id: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  const ignored = buildIgnoredLineMask(lines);
  let targetIdx = findLineByExplicitId(lines, id);
  if (
    targetIdx === -1 &&
    existingLineIndex !== undefined &&
    existingLineIndex >= 0 &&
    existingLineIndex < lines.length &&
    !ignored[existingLineIndex] &&
    (CHECKBOX_LINE_PATTERN.test(lines[existingLineIndex] ?? "") ||
      BULLET_LINE_PATTERN.test(lines[existingLineIndex] ?? ""))
  ) {
    targetIdx = existingLineIndex;
  }

  if (targetIdx === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIdx, 1);
  return { content: lines.join(eol), deleted: true };
}

function iterateSectionLines(
  content: string,
  sectionAliases: readonly string[],
): Array<{ lineIndex: number; line: string }> {
  const lines = content.split(/\r?\n/);
  const startLine = findFrontmatterEndLine(lines);
  const aliasSet = new Set(sectionAliases.map((s) => s.toLowerCase()));
  const result: Array<{ lineIndex: number; line: string }> = [];

  let inCodeBlock = false;
  let inSection = false;
  let sectionLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim().toLowerCase();
      if (aliasSet.has(text)) {
        inSection = true;
        sectionLevel = level;
      } else if (inSection && level <= sectionLevel) {
        inSection = false;
      }
      continue;
    }

    if (inSection) {
      result.push({ lineIndex: i, line });
    }
  }

  return result;
}

// ============================================================================
// Risk Register (`## Risks` / `## Risk Register`, prefix `pfr-`)
// ============================================================================

const RISK_SECTION_ALIASES = ["risks", "risk register"];

function parseRiskProbability(raw: string | undefined): RiskProbability {
  const lower = raw?.trim().toLowerCase();
  return lower && (RISK_PROBABILITIES as readonly string[]).includes(lower)
    ? (lower as RiskProbability)
    : "medium";
}

function parseRiskImpact(raw: string | undefined): RiskImpact {
  const lower = raw?.trim().toLowerCase();
  return lower && (RISK_IMPACTS as readonly string[]).includes(lower)
    ? (lower as RiskImpact)
    : "medium";
}

function parseRiskStatus(
  raw: string | undefined,
  checkChar: string | null,
): RiskStatus {
  if (checkChar === "x") return "closed";
  const lower = raw?.trim().toLowerCase();
  return lower && (RISK_STATUSES as readonly string[]).includes(lower)
    ? (lower as RiskStatus)
    : "open";
}

export function parseRisksFromMarkdown(
  projectId: string,
  content: string,
): RiskRecord[] {
  const entries = iterateSectionLines(content, RISK_SECTION_ALIASES);
  const risks: RiskRecord[] = [];

  for (const { lineIndex, line } of entries) {
    let checkChar: string | null = null;
    let rawRest: string | null = null;
    const cb = CHECKBOX_LINE_PATTERN.exec(line);
    if (cb) {
      checkChar = cb[2]!.toLowerCase();
      rawRest = cb[3]!;
    } else {
      const bullet = BULLET_LINE_PATTERN.exec(line);
      if (bullet) rawRest = bullet[2]!;
    }
    if (rawRest === null) continue;

    const { cleanText, fields } = parseInlineMetadata(rawRest);
    if (!cleanText) continue;

    const hasExplicitId = isValidForgeId(fields.id, "pfr");
    const id = hasExplicitId
      ? fields.id!
      : `pfr-${hashToSuffix(`${projectId}:risk:${lineIndex}:${cleanText}`)}`;

    risks.push({
      id,
      projectId,
      description: cleanText,
      probability: parseRiskProbability(fields.prob ?? fields.probability),
      impact: parseRiskImpact(fields.impact),
      mitigation: fields.mitigation?.trim() ?? "",
      owner: fields.owner?.trim() ?? "",
      status: parseRiskStatus(fields.status, checkChar),
      lineIndex,
      hasExplicitId,
    });
  }

  return risks;
}

export function serializeRiskLine(
  risk: Omit<RiskRecord, "lineIndex" | "hasExplicitId">,
): string {
  const checkbox = risk.status === "closed" ? "x" : " ";
  const parts: string[] = [`- [${checkbox}] ${risk.description.trim()}`];
  parts.push(`[id:: ${risk.id}]`);
  parts.push(`[prob:: ${risk.probability}]`);
  parts.push(`[impact:: ${risk.impact}]`);
  if (risk.status !== "open" && risk.status !== "closed") {
    parts.push(`[status:: ${risk.status}]`);
  }
  if (risk.owner.trim()) {
    parts.push(`[owner:: ${sanitizeInlineValue(risk.owner)}]`);
  }
  if (risk.mitigation.trim()) {
    parts.push(`[mitigation:: ${sanitizeInlineValue(risk.mitigation)}]`);
  }
  return parts.join(" ");
}

export function upsertRiskInMarkdown(
  content: string,
  risk: Omit<RiskRecord, "lineIndex" | "hasExplicitId">,
  existingLineIndex?: number,
): string {
  return upsertLineInSection(
    content,
    "Risks",
    RISK_SECTION_ALIASES,
    serializeRiskLine(risk),
    risk.id,
    existingLineIndex,
  );
}

export function deleteRiskFromMarkdown(
  content: string,
  riskId: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  return deleteLineById(content, riskId, existingLineIndex);
}

// ============================================================================
// Issue Tracking (`## Issues`, prefix `pfi-`)
// ============================================================================

const ISSUE_SECTION_ALIASES = ["issues"];

function parseIssueSeverity(raw: string | undefined): IssueSeverity {
  const lower = raw?.trim().toLowerCase();
  return lower && (ISSUE_SEVERITIES as readonly string[]).includes(lower)
    ? (lower as IssueSeverity)
    : "medium";
}

function parseIssueStatus(
  raw: string | undefined,
  checkChar: string | null,
): IssueStatus {
  const lower = raw?.trim().toLowerCase();
  if (lower && (ISSUE_STATUSES as readonly string[]).includes(lower)) {
    return lower as IssueStatus;
  }
  if (checkChar === "x") return "resolved";
  return "open";
}

export function parseIssuesFromMarkdown(
  projectId: string,
  content: string,
): IssueRecord[] {
  const entries = iterateSectionLines(content, ISSUE_SECTION_ALIASES);
  const issues: IssueRecord[] = [];

  for (const { lineIndex, line } of entries) {
    let checkChar: string | null = null;
    let rawRest: string | null = null;
    const cb = CHECKBOX_LINE_PATTERN.exec(line);
    if (cb) {
      checkChar = cb[2]!.toLowerCase();
      rawRest = cb[3]!;
    } else {
      const bullet = BULLET_LINE_PATTERN.exec(line);
      if (bullet) rawRest = bullet[2]!;
    }
    if (rawRest === null) continue;

    const { cleanText, fields } = parseInlineMetadata(rawRest);
    if (!cleanText) continue;

    const hasExplicitId = isValidForgeId(fields.id, "pfi");
    const id = hasExplicitId
      ? fields.id!
      : `pfi-${hashToSuffix(`${projectId}:issue:${lineIndex}:${cleanText}`)}`;

    const relatedTasks = (fields.tasks ?? "")
      .split(/[,;\s]+/)
      .map((t) => t.trim())
      .filter((t) => isValidForgeId(t, "pft"));

    issues.push({
      id,
      projectId,
      title: cleanText,
      description: fields.desc?.trim() ?? "",
      severity: parseIssueSeverity(fields.severity),
      status: parseIssueStatus(fields.status, checkChar),
      owner: fields.owner?.trim() ?? "",
      reportedDate: isValidIsoDate(fields.reported)
        ? fields.reported.trim()
        : null,
      resolvedDate: isValidIsoDate(fields.resolved)
        ? fields.resolved.trim()
        : null,
      relatedTasks,
      lineIndex,
      hasExplicitId,
    });
  }

  return issues;
}

export function serializeIssueLine(
  issue: Omit<IssueRecord, "lineIndex" | "hasExplicitId">,
): string {
  const checkbox =
    issue.status === "resolved" || issue.status === "closed" ? "x" : " ";
  const parts: string[] = [`- [${checkbox}] ${issue.title.trim()}`];
  parts.push(`[id:: ${issue.id}]`);
  parts.push(`[severity:: ${issue.severity}]`);
  parts.push(`[status:: ${issue.status}]`);
  if (issue.owner.trim()) {
    parts.push(`[owner:: ${sanitizeInlineValue(issue.owner)}]`);
  }
  if (issue.reportedDate && isValidIsoDate(issue.reportedDate)) {
    parts.push(`[reported:: ${issue.reportedDate}]`);
  }
  if (issue.resolvedDate && isValidIsoDate(issue.resolvedDate)) {
    parts.push(`[resolved:: ${issue.resolvedDate}]`);
  }
  if (issue.relatedTasks.length > 0) {
    parts.push(`[tasks:: ${issue.relatedTasks.join(", ")}]`);
  }
  if (issue.description.trim()) {
    parts.push(`[desc:: ${sanitizeInlineValue(issue.description)}]`);
  }
  return parts.join(" ");
}

export function upsertIssueInMarkdown(
  content: string,
  issue: Omit<IssueRecord, "lineIndex" | "hasExplicitId">,
  existingLineIndex?: number,
): string {
  return upsertLineInSection(
    content,
    "Issues",
    ISSUE_SECTION_ALIASES,
    serializeIssueLine(issue),
    issue.id,
    existingLineIndex,
  );
}

export function deleteIssueFromMarkdown(
  content: string,
  issueId: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  return deleteLineById(content, issueId, existingLineIndex);
}

// ============================================================================
// Change Log (`## Change Log` / `## Changelog`, prefix `pfc-`)
// ============================================================================

const CHANGELOG_SECTION_ALIASES = ["change log", "changelog"];

function parseChangeLogCategory(raw: string | undefined): ChangeLogCategory {
  const lower = raw?.trim().toLowerCase();
  return lower && (CHANGE_LOG_CATEGORIES as readonly string[]).includes(lower)
    ? (lower as ChangeLogCategory)
    : "other";
}

export function parseChangeLogFromMarkdown(
  projectId: string,
  content: string,
): ChangeLogEntry[] {
  const entries = iterateSectionLines(content, CHANGELOG_SECTION_ALIASES);
  const log: ChangeLogEntry[] = [];

  for (const { lineIndex, line } of entries) {
    const bullet = BULLET_LINE_PATTERN.exec(line);
    if (!bullet) continue;

    const { cleanText, fields } = parseInlineMetadata(bullet[2]!);
    if (!cleanText) continue;

    // Support leading ISO date `- 2027-03-10 Summary...` or `[date:: ...]`
    let date = isValidIsoDate(fields.date) ? fields.date.trim() : "";
    let summary = cleanText;
    const leadingDateMatch = /^(\d{4}-\d{2}-\d{2})\s+(?:[-–—:]\s*)?(.+)$/.exec(
      cleanText,
    );
    if (leadingDateMatch && isValidIsoDate(leadingDateMatch[1])) {
      date = date || leadingDateMatch[1]!;
      summary = leadingDateMatch[2]!.trim();
    }

    const hasExplicitId = isValidForgeId(fields.id, "pfc");
    const id = hasExplicitId
      ? fields.id!
      : `pfc-${hashToSuffix(`${projectId}:chg:${lineIndex}:${summary}`)}`;

    log.push({
      id,
      projectId,
      date: date || "",
      category: parseChangeLogCategory(fields.category),
      summary,
      impact: fields.impact?.trim() ?? "",
      author: fields.author?.trim() ?? "",
      lineIndex,
      hasExplicitId,
    });
  }

  return log;
}

export function serializeChangeLogLine(
  entry: Omit<ChangeLogEntry, "lineIndex" | "hasExplicitId">,
): string {
  const prefix = entry.date ? `- ${entry.date} ` : "- ";
  const parts: string[] = [`${prefix}${entry.summary.trim()}`];
  parts.push(`[id:: ${entry.id}]`);
  parts.push(`[category:: ${entry.category}]`);
  if (entry.author.trim()) {
    parts.push(`[author:: ${sanitizeInlineValue(entry.author)}]`);
  }
  if (entry.impact.trim()) {
    parts.push(`[impact:: ${sanitizeInlineValue(entry.impact)}]`);
  }
  return parts.join(" ");
}

export function upsertChangeLogInMarkdown(
  content: string,
  entry: Omit<ChangeLogEntry, "lineIndex" | "hasExplicitId">,
  existingLineIndex?: number,
): string {
  return upsertLineInSection(
    content,
    "Change Log",
    CHANGELOG_SECTION_ALIASES,
    serializeChangeLogLine(entry),
    entry.id,
    existingLineIndex,
  );
}

export function deleteChangeLogFromMarkdown(
  content: string,
  entryId: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  return deleteLineById(content, entryId, existingLineIndex);
}

// ============================================================================
// Batch Baseline Snapshot Capture
// ============================================================================

/**
 * Snapshots every dated task's current `startDate` and `dueDate` into
 * `[bstart:: ...]` and `[bdue:: ...]` inline fields atomically in Markdown.
 */
export function captureTaskBaselinesInMarkdown(
  projectId: string,
  content: string,
  defaultPriority = "medium",
): { content: string; capturedCount: number } {
  const tasks = parseTasksFromMarkdown(projectId, content, defaultPriority);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  let capturedCount = 0;

  for (const task of tasks) {
    if (!task.startDate && !task.dueDate) continue;
    if (task.lineIndex < 0 || task.lineIndex >= lines.length) continue;

    const updated = {
      ...task,
      baselineStartDate: task.startDate ?? task.dueDate,
      baselineDueDate: task.dueDate ?? task.startDate,
    };
    lines[task.lineIndex] = serializeTaskLine(updated);
    capturedCount += 1;
  }

  return { content: lines.join(eol), capturedCount };
}
