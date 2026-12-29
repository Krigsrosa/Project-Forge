import { classifyKnowledgeCategory } from "../core/KnowledgeParser";
import { isTaskOverdue } from "../core/TaskMilestoneParser";
import type {
  AutomatedStatusSummary,
  DecisionRecord,
  IssueRecord,
  LabTestRecord,
  MeetingActionItemSuggestion,
  MilestoneRecord,
  ProjectRecord,
  RelationshipSuggestion,
  RiskRecord,
  SuggestionConfidence,
  TaskCategory,
  TaskRecord,
  TaskSuggestion,
} from "../models/types";
import {
  addIsoDays,
  formatLocalDateToIso,
  isValidIsoDate,
} from "../utils/dates";

const STOPWORDS = new Set([
  "about",
  "after",
  "also",
  "and",
  "are",
  "because",
  "been",
  "before",
  "between",
  "both",
  "but",
  "can",
  "com",
  "could",
  "das",
  "dos",
  "each",
  "for",
  "from",
  "have",
  "into",
  "its",
  "more",
  "not",
  "notes",
  "para",
  "project",
  "projects",
  "should",
  "that",
  "the",
  "their",
  "there",
  "these",
  "this",
  "those",
  "through",
  "under",
  "using",
  "very",
  "when",
  "where",
  "which",
  "while",
  "will",
  "with",
  "would",
  "your",
]);

const LAB_KEYWORDS =
  /\b(lab|laboratory|coupon|sample|specimen|tensile|corrosion|spectrometry|oes|sem|salt-spray|chamber|thermocouple|metallography|assay|trial|test\s*code|lab-\d+)\b/i;

const ANALYSIS_KEYWORDS =
  /\b(analy[sz]e|analysis|correlat|simulat|evaluat|benchmark|audit|funnel|model|report|review|findings|baseline|study|assessment)\b/i;

export interface MeetingNoteContentInput {
  filePath: string;
  basename: string;
  meetingDate: string | null;
  content: string;
}

export interface LinkedNoteCheckboxInput {
  filePath: string;
  basename: string;
  category: string;
  content: string;
}

export interface CandidateVaultNoteInput {
  filePath: string;
  basename: string;
  frontmatter: Record<string, unknown> | null;
  tags: string[];
  outgoingLinks: string[];
  previewText: string;
}

function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenizeKeywords(text: string): Set<string> {
  const normalized = normalizeTitle(text);
  const tokens = new Set<string>();
  for (const raw of normalized.split(/\s+/)) {
    if (raw.length >= 3 && !STOPWORDS.has(raw)) {
      tokens.add(raw);
    }
  }
  return tokens;
}

function stripFrontmatter(content: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(content);
  return match ? content.slice(match[0].length) : content;
}

function hashId(prefix: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(36).padStart(7, "0").slice(0, 7)}`;
}

/**
 * Infers a Project Forge task category (`lab`, `analysis`, or `task`) from
 * free-form text using deterministic local keyword rules.
 */
export function inferTaskCategoryFromText(text: string): TaskCategory {
  if (
    /\b(analy[sz]e|analysis|correlat|simulat|benchmark|funnel|study|assessment)\b/i.test(
      text,
    )
  ) {
    return "analysis";
  }
  if (LAB_KEYWORDS.test(text)) {
    return "lab";
  }
  if (ANALYSIS_KEYWORDS.test(text)) {
    return "analysis";
  }
  return "task";
}

function isAlreadyTrackedTitle(
  candidateTitle: string,
  existingNormalizedTitles: readonly string[],
): boolean {
  const norm = normalizeTitle(candidateTitle);
  if (norm.length === 0) return true;
  return existingNormalizedTitles.some(
    (existing) =>
      existing === norm ||
      (norm.length >= 12 &&
        existing.length >= 12 &&
        (existing.includes(norm) || norm.includes(existing))),
  );
}

/**
 * Extracts unchecked action items from linked meeting notes, parsing optional
 * `@Owner` mentions, `[owner:: ...]` inline fields, and `YYYY-MM-DD` dates.
 */
export function extractMeetingActionItems(
  projectId: string,
  meetingNotes: readonly MeetingNoteContentInput[],
  existingTasks: readonly TaskRecord[],
): MeetingActionItemSuggestion[] {
  const existingTitles = existingTasks.map((t) => normalizeTitle(t.title));
  const results: MeetingActionItemSuggestion[] = [];
  const seenKey = new Set<string>();

  for (const note of meetingNotes) {
    const body = stripFrontmatter(note.content);
    const lines = body.split(/\r?\n/);
    let inCodeBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (/^\s*```/.test(line)) {
        inCodeBlock = !inCodeBlock;
        continue;
      }
      if (inCodeBlock) continue;

      const match = /^\s*[-*+]\s+\[\s\]\s+(.+)$/.exec(line);
      if (!match) continue;

      let rawText = match[1]!.trim();
      if (
        rawText.length < 3 ||
        /^action item\s*\(output\)/i.test(rawText.replace(/^[^\w]+/, "").trim())
      ) {
        continue;
      }

      let suggestedOwner = "";
      let suggestedDueDate: string | null = null;

      // Inline [owner:: Name] / [due:: YYYY-MM-DD]
      rawText = rawText.replace(
        /\[owner::\s*([^\]]+)\]/gi,
        (_m, owner: string) => {
          suggestedOwner = owner.trim();
          return "";
        },
      );
      rawText = rawText.replace(/\[due::\s*([^\]]+)\]/gi, (_m, due: string) => {
        if (isValidIsoDate(due.trim())) {
          suggestedDueDate = due.trim();
        }
        return "";
      });

      // Trailing `→ **@Owner**` or `@Owner`
      const arrowOwner =
        /\s*(?:→|->)\s*(?:\*\*)?@([^*,\n]+?)(?:\*\*)?\s*$/i.exec(rawText);
      if (arrowOwner) {
        if (!suggestedOwner) {
          suggestedOwner = arrowOwner[1]!.trim();
        }
        rawText = rawText.slice(0, arrowOwner.index).trim();
      } else {
        const atOwner = /(?:^|\s)@([A-Za-z0-9._-]+)/.exec(rawText);
        if (atOwner && !suggestedOwner) {
          suggestedOwner = atOwner[1]!.trim();
        }
      }

      // Inline ISO date fallback
      if (!suggestedDueDate) {
        const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(rawText);
        if (isoMatch && isValidIsoDate(isoMatch[1])) {
          suggestedDueDate = isoMatch[1]!;
        }
      }

      // Strip leading decorative emojis/symbols cleanly
      const cleanTitle = rawText
        .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+/u, "")
        .replace(/\s+/g, " ")
        .trim();

      if (cleanTitle.length < 3) continue;
      const dedupeKey = `${note.filePath}:${normalizeTitle(cleanTitle)}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);

      const alreadyTracked = isAlreadyTrackedTitle(cleanTitle, existingTitles);

      results.push({
        id: hashId("act", `${projectId}:${note.filePath}:${i}:${cleanTitle}`),
        projectId,
        sourceFilePath: note.filePath,
        sourceBasename: note.basename,
        meetingDate: note.meetingDate,
        title: cleanTitle,
        suggestedOwner,
        suggestedDueDate,
        suggestedCategory: inferTaskCategoryFromText(cleanTitle),
        alreadyTracked,
      });
    }
  }

  return results.sort((a, b) => {
    if (a.alreadyTracked !== b.alreadyTracked) {
      return a.alreadyTracked ? 1 : -1;
    }
    return (b.meetingDate ?? "").localeCompare(a.meetingDate ?? "");
  });
}

export interface TaskSuggestionsInput {
  project: ProjectRecord;
  tasks: readonly TaskRecord[];
  milestones: readonly MilestoneRecord[];
  risks: readonly RiskRecord[];
  issues: readonly IssueRecord[];
  labTests: readonly LabTestRecord[];
  linkedNotes: readonly LinkedNoteCheckboxInput[];
  todayIso?: string;
}

/**
 * Generates deterministic, explainable task suggestions from milestones, open
 * high-severity risks & issues, lab tests needing reports, and unchecked
 * checklists in linked analysis/documentation notes.
 */
export function generateTaskSuggestions(
  input: TaskSuggestionsInput,
): TaskSuggestion[] {
  const todayIso = input.todayIso ?? formatLocalDateToIso(new Date());
  const upcomingCutoff = addIsoDays(todayIso, 30) ?? todayIso;
  const existingTitles = input.tasks.map((t) => normalizeTitle(t.title));
  const suggestions: TaskSuggestion[] = [];
  const seenTitles = new Set<string>();

  const pushUnique = (suggestion: TaskSuggestion) => {
    const norm = normalizeTitle(suggestion.title);
    if (
      norm.length < 3 ||
      seenTitles.has(norm) ||
      isAlreadyTrackedTitle(suggestion.title, existingTitles)
    ) {
      return;
    }
    seenTitles.add(norm);
    suggestions.push(suggestion);
  };

  // 1. Open high/critical issues without a matching task
  for (const issue of input.issues) {
    if (issue.status === "resolved" || issue.status === "closed") continue;
    if (issue.severity !== "high" && issue.severity !== "critical") continue;
    pushUnique({
      id: hashId("sug", `issue:${issue.id}`),
      projectId: input.project.id,
      title: `Resolve issue: ${issue.title}`,
      reason: `Open ${issue.severity} severity issue has no tracked resolution task.`,
      sourceType: "issue",
      sourceLabel: `Issue ${issue.id}`,
      confidence: "high",
      suggestedPriority: issue.severity,
      suggestedCategory: inferTaskCategoryFromText(issue.title),
      suggestedDueDate: addIsoDays(todayIso, 7),
      suggestedOwner: issue.owner || input.project.owner,
    });
  }

  // 2. Open/mitigating risks with critical/high impact or high probability
  for (const risk of input.risks) {
    if (risk.status === "closed") continue;
    if (
      risk.impact !== "critical" &&
      risk.impact !== "high" &&
      risk.probability !== "high"
    ) {
      continue;
    }
    const title = risk.mitigation
      ? `Mitigate risk: ${risk.mitigation}`
      : `Implement mitigation for risk: ${risk.description}`;
    const isSevere = risk.impact === "critical" || risk.impact === "high";
    pushUnique({
      id: hashId("sug", `risk:${risk.id}`),
      projectId: input.project.id,
      title,
      reason: `Active risk (${risk.probability} probability / ${risk.impact} impact) needs an actionable mitigation task.`,
      sourceType: "risk",
      sourceLabel: `Risk ${risk.id}`,
      confidence: isSevere ? "high" : "medium",
      suggestedPriority: risk.impact === "critical" ? "critical" : isSevere ? "high" : "medium",
      suggestedCategory: "task",
      suggestedDueDate: addIsoDays(todayIso, risk.impact === "critical" ? 7 : 14),
      suggestedOwner: risk.owner || input.project.owner,
    });
  }

  // 3. Lab tests that are overdue or completed/in-progress without a report note or attachment
  for (const labTest of input.labTests) {
    if (labTest.status === "cancelled") continue;
    const hasReport =
      labTest.reportNote.trim().length > 0 ||
      labTest.reportAttachments.length > 0;
    const isOverdue =
      labTest.status !== "completed" &&
      labTest.expectedEndDate !== null &&
      labTest.expectedEndDate < todayIso;

    if (isOverdue) {
      pushUnique({
        id: hashId("sug", `lab-overdue:${labTest.id}`),
        projectId: input.project.id,
        title: `Follow up overdue lab test ${labTest.code}${labTest.title ? ` — ${labTest.title}` : ""}`,
        reason: `Lab test ${labTest.code} passed its forecast end date (${labTest.expectedEndDate}).`,
        sourceType: "lab-test",
        sourceLabel: labTest.code,
        confidence: "high",
        suggestedPriority: "high",
        suggestedCategory: "lab",
        suggestedDueDate: addIsoDays(todayIso, 3),
        suggestedOwner: input.project.owner,
      });
    } else if (labTest.status === "completed" && !hasReport) {
      pushUnique({
        id: hashId("sug", `lab-report:${labTest.id}`),
        projectId: input.project.id,
        title: `Document report for completed lab test ${labTest.code}`,
        reason: `Lab test ${labTest.code} is completed but has no linked report note or attachment.`,
        sourceType: "lab-test",
        sourceLabel: labTest.code,
        confidence: "medium",
        suggestedPriority: "medium",
        suggestedCategory: "analysis",
        suggestedDueDate: addIsoDays(todayIso, 7),
        suggestedOwner: input.project.owner,
      });
    }
  }

  // 4. Upcoming or missed milestones whose deliverables are not yet tracked
  for (const milestone of input.milestones) {
    if (milestone.status === "achieved") continue;
    const isUrgent =
      milestone.status === "missed" ||
      (milestone.plannedDate !== null &&
        milestone.plannedDate <= upcomingCutoff);
    if (!isUrgent) continue;

    pushUnique({
      id: hashId("sug", `milestone:${milestone.id}`),
      projectId: input.project.id,
      title: `Prepare deliverables for milestone: ${milestone.title}`,
      reason:
        milestone.status === "missed"
          ? `Milestone "${milestone.title}" is marked missed (${milestone.plannedDate ?? "unscheduled"}).`
          : `Milestone "${milestone.title}" is due soon (${milestone.plannedDate}).`,
      sourceType: "milestone",
      sourceLabel: milestone.title,
      confidence: milestone.status === "missed" ? "high" : "medium",
      suggestedPriority: milestone.status === "missed" ? "high" : "medium",
      suggestedCategory: "task",
      suggestedDueDate: milestone.plannedDate,
      suggestedOwner: input.project.owner,
    });
  }

  // 5. Unchecked checkboxes in linked analysis/documentation/research notes
  for (const note of input.linkedNotes) {
    if (note.category === "meeting") continue;
    const body = stripFrontmatter(note.content);
    const lines = body.split(/\r?\n/);
    let inCodeBlock = false;
    let addedForNote = 0;

    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        inCodeBlock = !inCodeBlock;
        continue;
      }
      if (inCodeBlock || addedForNote >= 5) continue;

      const match = /^\s*[-*+]\s+\[\s\]\s+(.+)$/.exec(line);
      if (!match) continue;
      const cleanTitle = match[1]!.replace(/\s+/g, " ").trim();
      if (cleanTitle.length < 4) continue;

      const beforeCount = suggestions.length;
      pushUnique({
        id: hashId("sug", `note:${note.filePath}:${cleanTitle}`),
        projectId: input.project.id,
        title: cleanTitle,
        reason: `Unchecked item found in linked ${note.category} note "${note.basename}".`,
        sourceType: "note-checkbox",
        sourceLabel: note.basename,
        sourceFilePath: note.filePath,
        confidence: "low",
        suggestedPriority: "medium",
        suggestedCategory:
          note.category === "analysis"
            ? "analysis"
            : inferTaskCategoryFromText(cleanTitle),
        suggestedDueDate: null,
        suggestedOwner: "",
      });
      if (suggestions.length > beforeCount) {
        addedForNote += 1;
      }
    }
  }

  const rank: Record<SuggestionConfidence, number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return suggestions.sort((a, b) => rank[a.confidence] - rank[b.confidence]);
}

export interface StatusSummaryInput {
  project: ProjectRecord;
  tasks: readonly TaskRecord[];
  milestones: readonly MilestoneRecord[];
  decisions: readonly DecisionRecord[];
  risks: readonly RiskRecord[];
  issues: readonly IssueRecord[];
  labTests: readonly LabTestRecord[];
  windowDays?: number;
  todayIso?: string;
}

/**
 * Generates an executive-ready, 100% deterministic Markdown status summary
 * covering progress, recent wins, blockers, lab tests, and next actions.
 */
export function generateAutomatedStatusSummary(
  input: StatusSummaryInput,
): AutomatedStatusSummary {
  const todayIso = input.todayIso ?? formatLocalDateToIso(new Date());
  const windowDays = Math.max(1, input.windowDays ?? 14);
  const windowStart = addIsoDays(todayIso, -windowDays) ?? todayIso;

  const activeTasks = input.tasks.filter((t) => t.status !== "cancelled");
  const completedTasks = activeTasks.filter((t) => t.status === "done");
  const openTasks = activeTasks.filter((t) => t.status !== "done");
  const overdueTasks = openTasks.filter((t) => isTaskOverdue(t, todayIso));
  const blockedTasks = openTasks.filter((t) => t.status === "blocked");
  const inProgressTasks = openTasks.filter((t) => t.status === "in-progress");

  const completionPercent =
    input.project.progress !== null
      ? input.project.progress
      : activeTasks.length > 0
        ? Math.round((completedTasks.length / activeTasks.length) * 100)
        : 0;

  const recentCompletedTasks = completedTasks.filter((t) => {
    const d = t.completedDate ?? t.dueDate;
    return d !== null && d >= windowStart && d <= todayIso;
  });

  const recentAchievedMilestones = input.milestones.filter((m) => {
    if (m.status !== "achieved") return false;
    const d = m.actualDate ?? m.plannedDate;
    return d !== null && d >= windowStart && d <= todayIso;
  });

  const recentDecisions = input.decisions.filter(
    (d) => d.date !== null && d.date >= windowStart && d.date <= todayIso,
  );

  const openHighRisks = input.risks.filter(
    (r) =>
      r.status !== "closed" &&
      (r.impact === "critical" ||
        r.impact === "high" ||
        r.probability === "high"),
  );
  const openIssues = input.issues.filter(
    (i) => i.status === "open" || i.status === "investigating",
  );
  const activeLabTests = input.labTests.filter(
    (l) => l.status === "planned" || l.status === "in-progress",
  );
  const overdueLabTests = activeLabTests.filter(
    (l) => l.expectedEndDate !== null && l.expectedEndDate < todayIso,
  );

  const upcomingMilestones = input.milestones
    .filter((m) => m.status !== "achieved")
    .sort((a, b) =>
      (a.plannedDate ?? "9999-99-99").localeCompare(
        b.plannedDate ?? "9999-99-99",
      ),
    )
    .slice(0, 3);

  const healthHeadline =
    overdueTasks.length > 0 || blockedTasks.length > 0 || openIssues.length > 0
      ? `Attention needed — ${completionPercent}% complete with ${overdueTasks.length} overdue, ${blockedTasks.length} blocked, and ${openIssues.length} open issue(s).`
      : `On track — ${completionPercent}% complete (${completedTasks.length}/${activeTasks.length} tasks done).`;

  const lines: string[] = [
    `# Status Summary — ${input.project.name}`,
    "",
    `> **Date:** ${todayIso} · **Status:** ${input.project.status} · **Priority:** ${input.project.priority} · **Progress:** ${completionPercent}%`,
    `> ${healthHeadline}`,
    "",
    "## Snapshot",
    "",
    `- **Tasks:** ${completedTasks.length}/${activeTasks.length} completed (${inProgressTasks.length} in progress, ${blockedTasks.length} blocked, ${overdueTasks.length} overdue)`,
    `- **Milestones:** ${input.milestones.filter((m) => m.status === "achieved").length}/${input.milestones.length} achieved`,
    `- **Risks & Issues:** ${openHighRisks.length} high open risk(s), ${openIssues.length} open issue(s)`,
    `- **Lab Tests:** ${activeLabTests.length} active (${overdueLabTests.length} overdue), ${input.labTests.filter((l) => l.status === "completed").length} completed`,
    "",
    `## Recent Highlights (Last ${windowDays} Days)`,
    "",
  ];

  if (
    recentCompletedTasks.length === 0 &&
    recentAchievedMilestones.length === 0 &&
    recentDecisions.length === 0
  ) {
    lines.push(
      "- No completed tasks, milestones, or decisions recorded in this window.",
    );
  } else {
    for (const m of recentAchievedMilestones) {
      lines.push(
        `- **Milestone achieved:** ${m.title} (${m.actualDate ?? m.plannedDate})`,
      );
    }
    for (const t of recentCompletedTasks.slice(0, 6)) {
      lines.push(
        `- **Task done:** ${t.title}${t.owner ? ` (${t.owner})` : ""}`,
      );
    }
    for (const d of recentDecisions.slice(0, 4)) {
      lines.push(`- **Decision:** ${d.title} (${d.date})`);
    }
  }

  lines.push("", "## Blockers & Attention Items", "");
  if (
    overdueTasks.length === 0 &&
    blockedTasks.length === 0 &&
    openHighRisks.length === 0 &&
    openIssues.length === 0 &&
    overdueLabTests.length === 0
  ) {
    lines.push("- No active blockers, overdue items, or critical risks.");
  } else {
    for (const t of overdueTasks.slice(0, 5)) {
      lines.push(
        `- **Overdue task:** ${t.title} (due ${t.dueDate}${t.owner ? `, owner: ${t.owner}` : ""})`,
      );
    }
    for (const t of blockedTasks.slice(0, 5)) {
      lines.push(
        `- **Blocked task:** ${t.title}${t.owner ? ` (${t.owner})` : ""}`,
      );
    }
    for (const l of overdueLabTests.slice(0, 5)) {
      lines.push(
        `- **Overdue lab test:** ${l.code}${l.title ? ` — ${l.title}` : ""} (forecast ${l.expectedEndDate})`,
      );
    }
    for (const i of openIssues.slice(0, 4)) {
      lines.push(`- **Issue (${i.severity}):** ${i.title}`);
    }
    for (const r of openHighRisks.slice(0, 4)) {
      lines.push(`- **High risk:** ${r.description}`);
    }
  }

  lines.push("", "## Upcoming Focus", "");
  if (upcomingMilestones.length === 0 && inProgressTasks.length === 0) {
    lines.push("- No upcoming milestones or in-progress tasks scheduled.");
  } else {
    for (const m of upcomingMilestones) {
      lines.push(
        `- **Next milestone:** ${m.title}${m.plannedDate ? ` (target ${m.plannedDate})` : ""}`,
      );
    }
    for (const t of inProgressTasks.slice(0, 5)) {
      lines.push(
        `- **In progress:** ${t.title} (${t.progress}%${t.dueDate ? `, due ${t.dueDate}` : ""})`,
      );
    }
  }

  return {
    projectId: input.project.id,
    projectName: input.project.name,
    generatedAt: todayIso,
    windowDays,
    headline: healthHeadline,
    markdown: `${lines.join("\n")}\n`,
    metrics: {
      completionPercent,
      completedRecentCount: recentCompletedTasks.length,
      openTasksCount: openTasks.length,
      overdueTasksCount: overdueTasks.length,
      blockedTasksCount: blockedTasks.length,
      openHighRisksCount: openHighRisks.length,
      openIssuesCount: openIssues.length,
      activeLabTestsCount: activeLabTests.length,
    },
  };
}

export interface RelationshipSuggestionsInput {
  project: ProjectRecord;
  projectTasks: readonly TaskRecord[];
  alreadyLinkedPaths: ReadonlySet<string>;
  candidates: readonly CandidateVaultNoteInput[];
  minScore?: number;
  limit?: number;
}

/**
 * Scores unlinked vault notes against a project using purely local signals:
 * shared tags, keyword overlap (project name/description/tasks), 2-hop shared
 * wikilinks, and folder proximity.
 */
export function suggestNoteRelationships(
  input: RelationshipSuggestionsInput,
): RelationshipSuggestion[] {
  const minScore = input.minScore ?? 2;
  const limit = input.limit ?? 15;

  const projectTags = new Set(
    input.project.tags
      .map((t) => t.toLowerCase().replace(/^#+/, ""))
      .filter((t) => t.length > 0 && t !== "project"),
  );
  const projectNameTokens = tokenizeKeywords(input.project.name);
  const projectContextTokens = tokenizeKeywords(
    [
      input.project.name,
      input.project.description,
      ...input.projectTasks.map((t) => t.title),
    ].join(" "),
  );
  const normalizedProjectName = normalizeTitle(input.project.name);
  const projectFolderPrefix =
    input.project.folderPath.length > 0 ? `${input.project.folderPath}/` : "";

  const suggestions: RelationshipSuggestion[] = [];

  for (const candidate of input.candidates) {
    if (
      candidate.filePath === input.project.filePath ||
      input.alreadyLinkedPaths.has(candidate.filePath)
    ) {
      continue;
    }

    let score = 0;
    const reasons: string[] = [];

    // 1. Inside project folder (not yet explicitly linked)
    if (
      projectFolderPrefix.length > 0 &&
      candidate.filePath.startsWith(projectFolderPrefix)
    ) {
      score += 4;
      reasons.push("Inside project folder");
    }

    // 2. Project name phrase appears in note basename or preview
    const normBase = normalizeTitle(candidate.basename);
    const normPreview = normalizeTitle(candidate.previewText);
    if (
      normalizedProjectName.length >= 4 &&
      (normBase.includes(normalizedProjectName) ||
        normPreview.includes(normalizedProjectName))
    ) {
      score += 4;
      reasons.push(`Mentions "${input.project.name}"`);
    }

    // 3. Shared tags
    const sharedTags = candidate.tags
      .map((t) => t.toLowerCase().replace(/^#+/, ""))
      .filter((t) => projectTags.has(t));
    if (sharedTags.length > 0) {
      score += Math.min(6, sharedTags.length * 2);
      reasons.push(`Shared tags: ${sharedTags.slice(0, 3).join(", ")}`);
    }

    // 4. Shared 2-hop wikilinks (candidate links to notes already linked to this project)
    const sharedLinks = candidate.outgoingLinks.filter((link) =>
      input.alreadyLinkedPaths.has(link),
    );
    if (sharedLinks.length > 0) {
      score += Math.min(4, sharedLinks.length * 2);
      reasons.push(`Shares ${sharedLinks.length} linked note(s)`);
    }

    // 5. Keyword overlap
    const noteTokens = tokenizeKeywords(
      `${candidate.basename} ${candidate.previewText}`,
    );
    const matchedKeywords: string[] = [];
    for (const token of noteTokens) {
      if (projectNameTokens.has(token)) {
        score += 2;
        matchedKeywords.push(token);
      } else if (projectContextTokens.has(token)) {
        score += 1;
        matchedKeywords.push(token);
      }
    }
    if (matchedKeywords.length > 0) {
      reasons.push(
        `Shared keywords: ${[...new Set(matchedKeywords)].slice(0, 4).join(", ")}`,
      );
    }

    if (score < minScore) continue;

    const confidence: SuggestionConfidence =
      score >= 6 ? "high" : score >= 4 ? "medium" : "low";

    const suggestedCategory = classifyKnowledgeCategory(
      null,
      candidate.frontmatter,
      candidate.filePath,
      candidate.basename,
    );

    suggestions.push({
      filePath: candidate.filePath,
      basename: candidate.basename,
      score,
      confidence,
      reasons,
      suggestedCategory,
    });
  }

  return suggestions
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.basename.localeCompare(b.basename, undefined, {
        sensitivity: "base",
      });
    })
    .slice(0, limit);
}
