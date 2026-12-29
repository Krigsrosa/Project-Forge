import {
  KNOWLEDGE_CATEGORIES,
  LAB_TEST_STATUSES,
  type DecisionRecord,
  type KnowledgeCategory,
  type KnowledgeTimelineEvent,
  type KnowledgeTimelineEventKind,
  type LabTestRecord,
  type LabTestStatus,
  type MeetingNoteSummary,
  type MilestoneRecord,
  type ProjectRecord,
  type RelatedNoteRecord,
  type TaskRecord,
} from "../models/types";
import {
  compareIsoDates,
  formatLocalDateToIso,
  isValidIsoDate,
} from "../utils/dates";
import { isValidForgeId } from "../utils/identifiers";
import {
  findSafeLineByExplicitId,
  sanitizeMarkdownInlineTitle,
} from "./MarkdownSectionUtils";
import { coerceFrontmatterDate, coerceFrontmatterTags } from "./ProjectParser";

const INLINE_FIELD_PATTERN = /\[([a-z_]+)::\s*([^\]]*)\]/gi;
const WIKILINK_PATTERN = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
const ISO_IN_TEXT_PATTERN = /\b(\d{4}-\d{2}-\d{2})\b/;
const TASK_ID_IN_TEXT_PATTERN = /\b(pft-[a-z0-9]{4,32})\b/gi;
const DECISION_BULLET_PATTERN = /^(\s*[-*+])\s+(.+)$/;

export interface ManualRelatedLink {
  linkTarget: string;
  category: KnowledgeCategory | null;
  lineIndex: number;
}

function hashToSuffix(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
}

export function deriveFallbackDecisionId(
  projectId: string,
  lineIndex: number,
  title: string,
): string {
  return `pfd-${hashToSuffix(`${projectId}:${lineIndex}:${title.trim()}`)}`;
}

function sanitizeInlineValue(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]]/g, "")
    .trim();
}

function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines[0]?.trim() !== "---") return 0;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") return i + 1;
  }
  return 0;
}

function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function isKnowledgeCategory(
  value: string | undefined,
): value is KnowledgeCategory {
  return (
    value !== undefined &&
    (KNOWLEDGE_CATEGORIES as readonly string[]).includes(value)
  );
}

function normalizeLinkKey(target: string): string {
  return target
    .trim()
    .replace(/^\[\[|\]\]$/g, "")
    .replace(/\.md$/i, "")
    .toLowerCase();
}

function findSectionBounds(
  lines: readonly string[],
  sectionNames: readonly string[],
): { found: boolean; headingIndex: number; endIndex: number } {
  const startLine = findFrontmatterEndLine(lines);
  const targets = sectionNames.map((n) => n.toLowerCase());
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
      if (targets.includes(text)) {
        headingIndex = i;
        headingLevel = level;
      }
    } else if (level <= headingLevel) {
      let end = i;
      while (end > headingIndex + 1 && (lines[end - 1]?.trim() ?? "") === "") {
        end--;
      }
      return { found: true, headingIndex, endIndex: end };
    }
  }

  if (headingIndex !== -1) {
    let end = lines.length;
    while (end > headingIndex + 1 && (lines[end - 1]?.trim() ?? "") === "") {
      end--;
    }
    return { found: true, headingIndex, endIndex: end };
  }

  return { found: false, headingIndex: -1, endIndex: lines.length };
}

// ============================================================================
// Related Notes & Categorization
// ============================================================================

/**
 * Parses manual `[[wikilink]]` entries inside a project note's `## Related Notes`
 * or `## Documents` sections, preserving optional `[category:: ...]` hints.
 */
export function parseRelatedNoteLinksFromMarkdown(
  content: string,
): ManualRelatedLink[] {
  const lines = content.split(/\r?\n/);
  const results: ManualRelatedLink[] = [];

  for (const sectionName of ["related notes", "documents"]) {
    const bounds = findSectionBounds(lines, [sectionName]);
    if (!bounds.found) continue;

    let inCodeBlock = false;
    for (let i = bounds.headingIndex + 1; i < bounds.endIndex; i++) {
      const line = lines[i] ?? "";
      if (/^\s*```/.test(line)) {
        inCodeBlock = !inCodeBlock;
        continue;
      }
      if (inCodeBlock) continue;

      let explicitCategory: KnowledgeCategory | null =
        sectionName === "documents" ? "documentation" : null;

      line.replace(INLINE_FIELD_PATTERN, (_m, k: string, v: string) => {
        if (k.trim().toLowerCase() === "category") {
          const cat = v.trim().toLowerCase();
          if (isKnowledgeCategory(cat)) {
            explicitCategory = cat;
          }
        }
        return "";
      });

      const linkMatches = line.matchAll(WIKILINK_PATTERN);
      for (const match of linkMatches) {
        const target = match[1]?.trim();
        if (target) {
          results.push({
            linkTarget: target,
            category: explicitCategory,
            lineIndex: i,
          });
        }
      }
    }
  }

  return results;
}

/**
 * Adds a standard Obsidian `[[wikilink]]` under `## Related Notes` in the
 * project note without modifying the target note. Prevents duplicate links.
 */
export function appendRelatedNoteToMarkdown(
  content: string,
  linkTarget: string,
  category: KnowledgeCategory = "general",
): { content: string; added: boolean } {
  const cleanTarget = linkTarget
    .trim()
    .replace(/^\[\[|\]\]$/g, "")
    .replace(/\.md$/i, "");
  if (cleanTarget.length === 0) {
    return { content, added: false };
  }

  const existingLinks = parseRelatedNoteLinksFromMarkdown(content);
  const normalizedNew = normalizeLinkKey(cleanTarget);
  if (
    existingLinks.some(
      (item) => normalizeLinkKey(item.linkTarget) === normalizedNew,
    )
  ) {
    return { content, added: false };
  }

  const entryLine =
    category === "general"
      ? `- [[${cleanTarget}]]`
      : `- [[${cleanTarget}]] [category:: ${category}]`;

  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const bounds = findSectionBounds(lines, ["related notes"]);

  if (bounds.found) {
    lines.splice(bounds.endIndex, 0, entryLine);
    return { content: lines.join(newline), added: true };
  }

  const trimmedEnd = content.replace(/\s+$/, "");
  const prefix =
    trimmedEnd.length > 0 ? `${trimmedEnd}${newline}${newline}` : "";
  return {
    content: `${prefix}## Related Notes${newline}${newline}${entryLine}${newline}`,
    added: true,
  };
}

/**
 * Removes a manual `[[wikilink]]` entry from `## Related Notes` in the project
 * note while leaving the target note and all other sections untouched.
 */
export function removeRelatedNoteFromMarkdown(
  content: string,
  linkTarget: string,
): { content: string; removed: boolean } {
  const normalizedTarget = normalizeLinkKey(linkTarget);
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const existing = parseRelatedNoteLinksFromMarkdown(content);

  const exactMatch = existing.find(
    (item) => normalizeLinkKey(item.linkTarget) === normalizedTarget,
  );
  const match =
    exactMatch ??
    existing.find((item) => {
      const itemNorm = normalizeLinkKey(item.linkTarget);
      const itemBase = itemNorm.split("/").pop() ?? itemNorm;
      const targetBase = normalizedTarget.split("/").pop() ?? normalizedTarget;
      return itemBase === targetBase;
    });

  if (!match) {
    return { content, removed: false };
  }

  const line = lines[match.lineIndex] ?? "";
  const allLinksOnLine = [...line.matchAll(/\[\[([^\]]+)\]\]/g)];
  if (allLinksOnLine.length > 1) {
    const escaped = match.linkTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const updatedLine = line
      .replace(new RegExp(`\\[\\[${escaped}(?:\\|[^\\]]+)?\\]\\]`, "i"), "")
      .replace(/\s{2,}/g, " ")
      .trimEnd();
    lines[match.lineIndex] = updatedLine;
  } else {
    lines.splice(match.lineIndex, 1);
  }
  return { content: lines.join(newline), removed: true };
}

/**
 * Non-destructively detects whether an unrelated vault note's YAML frontmatter
 * references a given project (via `project_id`, `project`, or `projects`).
 */
export function matchesProjectMetadata(
  frontmatter: Record<string, unknown> | null | undefined,
  project: Pick<ProjectRecord, "id" | "name" | "basename">,
): boolean {
  if (!frontmatter) return false;

  const candidates: string[] = [];
  for (const key of [
    "project_id",
    "project",
    "projects",
    "project_forge_ref",
  ]) {
    const val = frontmatter[key];
    if (typeof val === "string") {
      candidates.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string") candidates.push(item);
      }
    }
  }

  const idLower = project.id.toLowerCase();
  const nameLower = project.name.trim().toLowerCase();
  const baseLower = project.basename.trim().toLowerCase();

  for (const raw of candidates) {
    const cleaned = raw
      .trim()
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0]!
      .trim()
      .toLowerCase();
    if (cleaned === idLower || cleaned === nameLower || cleaned === baseLower) {
      return true;
    }
  }

  return false;
}

/**
 * Classifies a related note into Meeting / Research / Analysis / Documentation /
 * General without requiring rigid folder layouts or templates.
 */
export function classifyKnowledgeCategory(
  explicitCategory: KnowledgeCategory | null,
  frontmatter: Record<string, unknown> | null | undefined,
  filePath: string,
  basename: string,
): KnowledgeCategory {
  if (explicitCategory && explicitCategory !== "general") {
    return explicitCategory;
  }

  const rawType =
    typeof frontmatter?.type === "string"
      ? frontmatter.type.trim().toLowerCase()
      : "";
  const tags = coerceFrontmatterTags(frontmatter?.tags).map((t) =>
    t.toLowerCase(),
  );
  const pathLower = `${filePath} ${basename}`.toLowerCase();

  const matches = (keywords: readonly string[]): boolean =>
    keywords.some(
      (kw) =>
        rawType === kw ||
        rawType.includes(kw) ||
        tags.some((t) => t === kw || t.endsWith(`/${kw}`)),
    );

  if (matches(["meeting", "meetings", "minutes", "standup", "sync"])) {
    return "meeting";
  }
  if (matches(["research", "study", "literature", "discovery", "spike"])) {
    return "research";
  }
  if (matches(["analysis", "audit", "benchmark", "evaluation", "postmortem"])) {
    return "analysis";
  }
  if (
    matches([
      "doc",
      "docs",
      "documentation",
      "spec",
      "rfc",
      "architecture",
      "guide",
    ])
  ) {
    return "documentation";
  }

  // Gentle path/title heuristic fallback
  if (/\b(meeting|minutes|standup|retro|1-on-1|sync)\b/.test(pathLower)) {
    return "meeting";
  }
  if (/\b(research|study|discovery)\b/.test(pathLower)) {
    return "research";
  }
  if (/\b(analysis|audit|evaluation|benchmark)\b/.test(pathLower)) {
    return "analysis";
  }
  if (
    /\b(docs?|documentation|spec|rfc|architecture|runbook)\b/.test(pathLower)
  ) {
    return "documentation";
  }

  return explicitCategory ?? "general";
}

/**
 * Extracts a concise plain-text preview snippet from Markdown content,
 * stripping YAML frontmatter, headings, code fences, and inline field syntax.
 */
export function extractNotePreview(content: string, maxLength = 160): string {
  const body = stripFrontmatter(content)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(INLINE_FIELD_PATTERN, " ")
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (_m, target: string, alias?: string) => alias ?? target,
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (body.length <= maxLength) {
    return body;
  }
  return `${body.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Resolves a note's primary calendar date from YAML frontmatter (`date`,
 * `meeting_date`, `published`, `created`), falling back to a `YYYY-MM-DD` date
 * inside the filename or the file's modification timestamp.
 */
export function extractNoteDate(
  frontmatter: Record<string, unknown> | null | undefined,
  basename: string,
  modifiedAt = 0,
): string | null {
  if (frontmatter) {
    for (const key of [
      "meeting_date",
      "date",
      "published",
      "published_date",
      "created",
    ]) {
      const coerced = coerceFrontmatterDate(frontmatter[key]);
      if (coerced) return coerced;
    }
  }

  const nameMatch = ISO_IN_TEXT_PATTERN.exec(basename);
  if (nameMatch && isValidIsoDate(nameMatch[1])) {
    return nameMatch[1];
  }

  if (modifiedAt > 0) {
    return formatLocalDateToIso(new Date(modifiedAt));
  }
  return null;
}

/**
 * Flexible, template-agnostic Meeting Note extractor.
 * Extracts meeting date, participants, decisions, action items, and related
 * tasks from any Markdown meeting note without enforcing a fixed template.
 */
export function extractMeetingMetadata(
  filePath: string,
  basename: string,
  frontmatter: Record<string, unknown> | null | undefined,
  content: string,
  projectTasks: readonly TaskRecord[] = [],
  modifiedAt = 0,
): MeetingNoteSummary {
  const meetingDate = extractNoteDate(frontmatter, basename, modifiedAt);

  // Participants: YAML (`participants` / `attendees`) or inline `Participants: ...`
  const participantsSet = new Set<string>();
  const addParticipant = (raw: string) => {
    const cleaned = raw
      .trim()
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0]!
      .trim();
    if (cleaned.length > 0) participantsSet.add(cleaned);
  };

  if (frontmatter) {
    for (const key of ["participants", "attendees"]) {
      const val = frontmatter[key];
      if (typeof val === "string") {
        val.split(/[,;]+/).forEach(addParticipant);
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string") addParticipant(item);
        }
      }
    }
  }

  const body = stripFrontmatter(content);
  const lines = body.split(/\r?\n/);

  let inCodeBlock = false;
  let inDecisionsSection = false;
  let decisionsHeadingLevel = 0;
  const decisions: string[] = [];
  let actionItemsTotal = 0;
  let actionItemsCompleted = 0;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    // Inline participants line
    const partMatch =
      /^\s*(?:\*\*)?(?:participants|attendees)(?:\*\*)?:\s*(.+)$/i.exec(line);
    if (partMatch) {
      partMatch[1]!.split(/[,;]+/).forEach(addParticipant);
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim().toLowerCase();
      if (text === "decisions" || text === "key decisions") {
        inDecisionsSection = true;
        decisionsHeadingLevel = level;
      } else if (inDecisionsSection && level <= decisionsHeadingLevel) {
        inDecisionsSection = false;
      }
      continue;
    }

    // Inline `Decision: ...` anywhere in note
    const inlineDec =
      /^\s*(?:[-*+]\s+)?(?:\*\*)?decision(?:\*\*)?:\s*(.+)$/i.exec(line);
    if (inlineDec) {
      const text = inlineDec[1]!.trim();
      if (text.length > 0) decisions.push(text);
      continue;
    }

    // Bullet under `## Decisions`
    if (inDecisionsSection) {
      const bullet = /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
      if (bullet) {
        const text = bullet[1]!.trim();
        if (text.length > 0) decisions.push(text);
      }
    }

    // Standard Markdown checkboxes anywhere in meeting note = action items
    const checkbox = /^\s*[-*+]\s+\[([ xX])\]\s+\S/.exec(line);
    if (checkbox) {
      actionItemsTotal += 1;
      if (checkbox[1]!.toLowerCase() === "x") {
        actionItemsCompleted += 1;
      }
    }
  }

  // Related tasks: mentioned `pft-*` IDs + tasks whose relatedNotes link to this meeting
  const relatedTaskSet = new Set<string>();
  for (const match of body.matchAll(TASK_ID_IN_TEXT_PATTERN)) {
    relatedTaskSet.add(match[1]!.toLowerCase());
  }

  const normalizedPath = normalizeLinkKey(filePath);
  const normalizedBase = normalizeLinkKey(basename);
  for (const task of projectTasks) {
    const linksToMeeting = task.relatedNotes.some((note) => {
      const norm = normalizeLinkKey(note);
      return norm === normalizedPath || norm === normalizedBase;
    });
    if (linksToMeeting) {
      relatedTaskSet.add(task.id);
    }
  }

  return {
    meetingDate,
    participants: [...participantsSet],
    decisions,
    actionItemsTotal,
    actionItemsCompleted,
    relatedTaskIds: [...relatedTaskSet],
  };
}

// ============================================================================
// Decision Log Parser & Serializer
// ============================================================================

/**
 * Parses Decision Log entries under `## Decisions` or `## Decision Log` in a
 * project Markdown note.
 */
export function parseDecisionsFromMarkdown(
  projectId: string,
  content: string,
): DecisionRecord[] {
  const lines = content.split(/\r?\n/);
  const bounds = findSectionBounds(lines, ["decisions", "decision log"]);
  if (!bounds.found) return [];

  const decisions: DecisionRecord[] = [];
  let inCodeBlock = false;

  for (let i = bounds.headingIndex + 1; i < bounds.endIndex; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = DECISION_BULLET_PATTERN.exec(line);
    if (!match) continue;

    const rawRest = match[2]!;
    const fields: Record<string, string> = {};
    const relatedNotesSet = new Set<string>();

    const withoutFields = rawRest.replace(
      INLINE_FIELD_PATTERN,
      (_m, key: string, val: string) => {
        fields[key.trim().toLowerCase()] = val.trim();
        return " ";
      },
    );

    const withoutLinks = withoutFields.replace(
      WIKILINK_PATTERN,
      (_m, target: string) => {
        const cleaned = target.trim();
        if (cleaned.length > 0) relatedNotesSet.add(cleaned);
        return " ";
      },
    );

    const title = withoutLinks.replace(/\s+/g, " ").trim();
    if (title.length === 0) continue;

    const rawId = fields.id;
    const hasExplicitId = isValidForgeId(rawId, "pfd");
    const id = hasExplicitId
      ? rawId
      : deriveFallbackDecisionId(projectId, i, title);

    const date = isValidIsoDate(fields.date) ? fields.date.trim() : null;
    const context = fields.context?.trim() ?? "";

    const relatedTasks: string[] = [];
    if (fields.tasks) {
      const seen = new Set<string>();
      for (const token of fields.tasks.split(/[,;\s]+/)) {
        const cleaned = token.trim();
        if (isValidForgeId(cleaned, "pft") && !seen.has(cleaned)) {
          seen.add(cleaned);
          relatedTasks.push(cleaned);
        }
      }
    }

    const attachments: string[] = [];
    if (fields.attachments) {
      const seenAtt = new Set<string>();
      for (const rawAtt of fields.attachments.split(/[,;]+/)) {
        const cleaned = rawAtt
          .trim()
          .replace(/^\[\[|\]\]$/g, "")
          .split("|")[0]!
          .trim();
        if (cleaned.length > 0 && !seenAtt.has(cleaned)) {
          seenAtt.add(cleaned);
          attachments.push(cleaned);
        }
      }
    }

    decisions.push({
      id,
      projectId,
      title,
      date,
      context,
      relatedNotes: [...relatedNotesSet],
      relatedTasks,
      attachments,
      lineIndex: i,
      hasExplicitId,
    });
  }

  return decisions;
}

/**
 * Serializes a `DecisionRecord` into a readable Markdown bullet line.
 */
export function serializeDecisionLine(
  decision: Omit<DecisionRecord, "lineIndex" | "hasExplicitId">,
): string {
  const parts: string[] = [`- ${sanitizeMarkdownInlineTitle(decision.title)}`];
  parts.push(`[id:: ${decision.id}]`);
  if (decision.date) {
    parts.push(`[date:: ${decision.date}]`);
  }
  if (decision.context.trim().length > 0) {
    parts.push(`[context:: ${sanitizeInlineValue(decision.context)}]`);
  }
  if (decision.relatedTasks.length > 0) {
    parts.push(`[tasks:: ${decision.relatedTasks.join(", ")}]`);
  }
  const cleanAttachments = (decision.attachments ?? [])
    .map((a) => sanitizeInlineValue(a.trim().replace(/^\[\[|\]\]$/g, "")))
    .filter((a) => a.length > 0);
  if (cleanAttachments.length > 0) {
    parts.push(`[attachments:: ${cleanAttachments.join(", ")}]`);
  }
  for (const note of decision.relatedNotes) {
    const cleaned = note.trim().replace(/^\[\[|\]\]$/g, "");
    if (cleaned.length > 0) {
      parts.push(`[[${cleaned}]]`);
    }
  }
  return parts.join(" ");
}

function findLineByDecisionId(lines: readonly string[], id: string): number {
  return findSafeLineByExplicitId(lines, id);
}

/**
 * Inserts or updates a decision entry under `## Decisions` (creating the
 * section if absent) without touching YAML frontmatter or unrelated content.
 */
export function upsertDecisionInMarkdown(
  content: string,
  decision: Omit<DecisionRecord, "lineIndex" | "hasExplicitId">,
  fallbackLineIndex?: number,
): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const serialized = serializeDecisionLine(decision);

  let targetIndex = findLineByDecisionId(lines, decision.id);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    DECISION_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex !== -1) {
    const indent = /^(\s*)/.exec(lines[targetIndex] ?? "")?.[1] ?? "";
    lines[targetIndex] = `${indent}${serialized}`;
    return lines.join(newline);
  }

  const bounds = findSectionBounds(lines, ["decisions", "decision log"]);
  if (bounds.found) {
    lines.splice(bounds.endIndex, 0, serialized);
    return lines.join(newline);
  }

  const trimmedEnd = content.replace(/\s+$/, "");
  const prefix =
    trimmedEnd.length > 0 ? `${trimmedEnd}${newline}${newline}` : "";
  return `${prefix}## Decisions${newline}${newline}${serialized}${newline}`;
}

/**
 * Deletes a decision line cleanly from a project Markdown note.
 */
export function deleteDecisionFromMarkdown(
  content: string,
  decisionId: string,
  fallbackLineIndex?: number,
): { content: string; deleted: boolean } {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  let targetIndex = findLineByDecisionId(lines, decisionId);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    DECISION_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIndex, 1);
  return { content: lines.join(newline), deleted: true };
}

// ============================================================================
// Laboratory Test Traceability Parser & Serializer (`## Lab Tests`)
// ============================================================================

export function deriveFallbackLabTestId(
  projectId: string,
  lineIndex: number,
  code: string,
): string {
  return `pflt-${hashToSuffix(`${projectId}:${lineIndex}:${code.toLowerCase()}`)}`;
}

function coerceLabTestStatus(raw: string | undefined): LabTestStatus {
  const normalized = (raw ?? "").trim().toLowerCase();
  if ((LAB_TEST_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as LabTestStatus;
  }
  return "planned";
}

/**
 * Parses laboratory test traceability entries under `## Lab Tests` or
 * `## Laboratory Tests` in a project Markdown note.
 */
export function parseLabTestsFromMarkdown(
  projectId: string,
  content: string,
): LabTestRecord[] {
  const lines = content.split(/\r?\n/);
  const bounds = findSectionBounds(lines, ["lab tests", "laboratory tests"]);
  if (!bounds.found) return [];

  const records: LabTestRecord[] = [];
  let inCodeBlock = false;

  for (let i = bounds.headingIndex + 1; i < bounds.endIndex; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = /^\s*[-*+]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(line);
    if (!match) continue;

    const checkboxMark = match[1];
    const rawRest = match[2]!;
    const fields: Record<string, string> = {};
    let inlineWikilink = "";

    const withoutFields = rawRest.replace(
      INLINE_FIELD_PATTERN,
      (_m, key: string, val: string) => {
        fields[key.trim().toLowerCase()] = val.trim();
        return " ";
      },
    );

    const withoutLinks = withoutFields.replace(
      WIKILINK_PATTERN,
      (_m, target: string) => {
        const cleaned = target.trim();
        if (!inlineWikilink && cleaned.length > 0) {
          inlineWikilink = cleaned;
        }
        return " ";
      },
    );

    const displayText = withoutLinks.replace(/\s+/g, " ").trim();
    const explicitCode = fields.code?.trim() ?? "";

    let code = explicitCode;
    let title = displayText;
    if (!code && displayText.length > 0) {
      const splitMatch = /^([A-Za-z0-9._-]+)\s*(?:—|--|-|:)\s*(.+)$/.exec(
        displayText,
      );
      if (splitMatch) {
        code = splitMatch[1]!.trim();
        title = splitMatch[2]!.trim();
      } else {
        code = displayText;
        title = "";
      }
    } else if (code && title.toLowerCase().startsWith(code.toLowerCase())) {
      title = title
        .slice(code.length)
        .replace(/^\s*(?:—|--|-|:)\s*/, "")
        .trim();
    }

    if (code.length === 0) continue;

    const rawId = fields.id;
    const hasExplicitId = isValidForgeId(rawId, "pflt");
    const id = hasExplicitId
      ? rawId
      : deriveFallbackLabTestId(projectId, i, code);

    const status: LabTestStatus = fields.status
      ? coerceLabTestStatus(fields.status)
      : checkboxMark?.toLowerCase() === "x"
        ? "completed"
        : "planned";

    const startDate = isValidIsoDate(fields.start) ? fields.start.trim() : null;
    const expectedEndDate = isValidIsoDate(fields.expected_end)
      ? fields.expected_end.trim()
      : null;
    const actualEndDate = isValidIsoDate(fields.actual_end)
      ? fields.actual_end.trim()
      : null;

    const reportNote = (
      fields.report_note?.trim().replace(/^\[\[|\]\]$/g, "") ||
      inlineWikilink ||
      ""
    ).trim();

    const reportAttachments: string[] = [];
    if (fields.attachments) {
      const seen = new Set<string>();
      for (const rawAtt of fields.attachments.split(/[,;]+/)) {
        const cleaned = rawAtt
          .trim()
          .replace(/^\[\[|\]\]$/g, "")
          .split("|")[0]!
          .trim();
        if (cleaned.length > 0 && !seen.has(cleaned)) {
          seen.add(cleaned);
          reportAttachments.push(cleaned);
        }
      }
    }

    const notes = fields.notes?.trim() ?? "";

    records.push({
      id,
      projectId,
      code,
      title,
      status,
      startDate,
      expectedEndDate,
      actualEndDate,
      reportNote,
      reportAttachments,
      notes,
      lineIndex: i,
      hasExplicitId,
    });
  }

  return records;
}

/**
 * Serializes a `LabTestRecord` into a Markdown bullet line under `## Lab Tests`.
 */
export function serializeLabTestLine(
  labTest: Omit<LabTestRecord, "lineIndex" | "hasExplicitId">,
): string {
  const checkbox = labTest.status === "completed" ? "[x]" : "[ ]";
  const label =
    labTest.title.trim().length > 0
      ? `${labTest.code.trim()} — ${labTest.title.trim()}`
      : labTest.code.trim();

  const parts: string[] = [`- ${checkbox} ${label}`];
  parts.push(`[id:: ${labTest.id}]`);
  parts.push(`[code:: ${sanitizeInlineValue(labTest.code)}]`);
  parts.push(`[status:: ${labTest.status}]`);
  if (labTest.startDate) {
    parts.push(`[start:: ${labTest.startDate}]`);
  }
  if (labTest.expectedEndDate) {
    parts.push(`[expected_end:: ${labTest.expectedEndDate}]`);
  }
  if (labTest.actualEndDate) {
    parts.push(`[actual_end:: ${labTest.actualEndDate}]`);
  }
  const cleanReportNote = sanitizeInlineValue(
    labTest.reportNote.trim().replace(/^\[\[|\]\]$/g, ""),
  );
  if (cleanReportNote.length > 0) {
    parts.push(`[report_note:: ${cleanReportNote}]`);
  }
  const cleanAttachments = (labTest.reportAttachments ?? [])
    .map((a) => sanitizeInlineValue(a.trim().replace(/^\[\[|\]\]$/g, "")))
    .filter((a) => a.length > 0);
  if (cleanAttachments.length > 0) {
    parts.push(`[attachments:: ${cleanAttachments.join(", ")}]`);
  }
  if (labTest.notes.trim().length > 0) {
    parts.push(`[notes:: ${sanitizeInlineValue(labTest.notes)}]`);
  }
  return parts.join(" ");
}

/**
 * Inserts or updates a lab test entry under `## Lab Tests` (creating the
 * section if absent) without touching YAML frontmatter or unrelated content.
 */
export function upsertLabTestInMarkdown(
  content: string,
  labTest: Omit<LabTestRecord, "lineIndex" | "hasExplicitId">,
  fallbackLineIndex?: number,
): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const serialized = serializeLabTestLine(labTest);

  let targetIndex = findLineByDecisionId(lines, labTest.id);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    DECISION_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex !== -1) {
    const indent = /^(\s*)/.exec(lines[targetIndex] ?? "")?.[1] ?? "";
    lines[targetIndex] = `${indent}${serialized}`;
    return lines.join(newline);
  }

  const bounds = findSectionBounds(lines, ["lab tests", "laboratory tests"]);
  if (bounds.found) {
    lines.splice(bounds.endIndex, 0, serialized);
    return lines.join(newline);
  }

  const trimmedEnd = content.replace(/\s+$/, "");
  const prefix =
    trimmedEnd.length > 0 ? `${trimmedEnd}${newline}${newline}` : "";
  return `${prefix}## Lab Tests${newline}${newline}${serialized}${newline}`;
}

/**
 * Deletes a lab test line cleanly from a project Markdown note.
 */
export function deleteLabTestFromMarkdown(
  content: string,
  labTestId: string,
  fallbackLineIndex?: number,
): { content: string; deleted: boolean } {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  let targetIndex = findLineByDecisionId(lines, labTestId);
  if (
    targetIndex === -1 &&
    fallbackLineIndex !== undefined &&
    fallbackLineIndex >= 0 &&
    fallbackLineIndex < lines.length &&
    DECISION_BULLET_PATTERN.test(lines[fallbackLineIndex] ?? "")
  ) {
    targetIndex = fallbackLineIndex;
  }

  if (targetIndex === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIndex, 1);
  return { content: lines.join(newline), deleted: true };
}

// ============================================================================
// Chronological Knowledge Timeline
// ============================================================================

/**
 * Builds a chronological Knowledge Timeline aggregating real project events:
 * meetings, research/analysis/documentation notes, recorded decisions,
 * laboratory tests, achieved milestones, and completed tasks.
 */
export function buildKnowledgeTimeline(
  relatedNotes: readonly RelatedNoteRecord[],
  decisions: readonly DecisionRecord[],
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  allowedKinds?: ReadonlySet<KnowledgeTimelineEventKind>,
  labTests: readonly LabTestRecord[] = [],
): KnowledgeTimelineEvent[] {
  const events: KnowledgeTimelineEvent[] = [];

  for (const note of relatedNotes) {
    const date = note.meetingSummary?.meetingDate ?? note.noteDate;
    if (!date || !isValidIsoDate(date)) continue;

    let kind: KnowledgeTimelineEventKind;
    let summary: string;

    if (note.category === "meeting") {
      kind = "meeting";
      const parts: string[] = [];
      if (note.meetingSummary?.participants.length) {
        parts.push(
          `Participants: ${note.meetingSummary.participants.join(", ")}`,
        );
      }
      if (note.meetingSummary?.actionItemsTotal) {
        parts.push(
          `Actions: ${note.meetingSummary.actionItemsCompleted}/${note.meetingSummary.actionItemsTotal}`,
        );
      }
      summary = parts.join(" · ") || note.preview;
    } else if (note.category === "research") {
      kind = "research";
      summary = note.preview || "Research note linked to project";
    } else if (note.category === "analysis") {
      kind = "analysis";
      summary = note.preview || "Analysis note published";
    } else {
      kind = "documentation";
      summary = note.preview || "Project documentation note";
    }

    if (allowedKinds && !allowedKinds.has(kind)) continue;

    events.push({
      id: `note:${note.filePath}`,
      kind,
      date,
      title: note.basename,
      summary,
      filePath: note.filePath,
    });
  }

  for (const decision of decisions) {
    if (!decision.date || !isValidIsoDate(decision.date)) continue;
    if (allowedKinds && !allowedKinds.has("decision")) continue;

    events.push({
      id: `decision:${decision.id}`,
      kind: "decision",
      date: decision.date,
      title: decision.title,
      summary: decision.context || "Project decision recorded",
      decisionId: decision.id,
    });
  }

  for (const labTest of labTests) {
    const date = isValidIsoDate(labTest.actualEndDate)
      ? labTest.actualEndDate
      : isValidIsoDate(labTest.startDate)
        ? labTest.startDate
        : isValidIsoDate(labTest.expectedEndDate)
          ? labTest.expectedEndDate
          : null;
    if (!date) continue;
    if (allowedKinds && !allowedKinds.has("lab-test")) continue;

    const title = labTest.title
      ? `Lab Test ${labTest.code}: ${labTest.title}`
      : `Lab Test ${labTest.code}`;
    const summaryParts = [`Status: ${labTest.status}`];
    if (labTest.expectedEndDate) {
      summaryParts.push(`Expected end: ${labTest.expectedEndDate}`);
    }
    events.push({
      id: `lab-test:${labTest.id}`,
      kind: "lab-test",
      date,
      title,
      summary: summaryParts.join(" · "),
      labTestId: labTest.id,
    });
  }

  for (const milestone of milestones) {
    if (milestone.status !== "achieved") continue;
    const date = isValidIsoDate(milestone.actualDate)
      ? milestone.actualDate
      : isValidIsoDate(milestone.plannedDate)
        ? milestone.plannedDate
        : null;
    if (!date) continue;
    if (allowedKinds && !allowedKinds.has("milestone")) continue;

    events.push({
      id: `milestone:${milestone.id}`,
      kind: "milestone",
      date,
      title: `Milestone achieved: ${milestone.title}`,
      summary:
        milestone.deliverables.length > 0
          ? `Deliverables: ${milestone.deliverables.join(", ")}`
          : "Milestone completed",
      milestoneId: milestone.id,
    });
  }

  for (const task of tasks) {
    if (task.status !== "done") continue;
    const date = isValidIsoDate(task.completedDate)
      ? task.completedDate
      : isValidIsoDate(task.dueDate)
        ? task.dueDate
        : null;
    if (!date) continue;
    if (allowedKinds && !allowedKinds.has("task")) continue;

    events.push({
      id: `task:${task.id}`,
      kind: "task",
      date,
      title: `Task completed: ${task.title}`,
      summary: task.owner ? `Completed by ${task.owner}` : "Task finished",
      taskId: task.id,
    });
  }

  // Sort most recent first, breaking ties alphabetically
  return events.sort((a, b) => {
    const cmp = compareIsoDates(b.date, a.date);
    if (cmp !== 0) return cmp;
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}
