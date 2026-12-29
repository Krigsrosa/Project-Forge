import type {
  ChangeLogEntry,
  DecisionRecord,
  IssueRecord,
  MilestoneRecord,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../models/types";
import {
  diffIsoDays,
  formatLocalDateToIso,
  isValidIsoDate,
} from "../utils/dates";
import {
  buildWbsTree,
  computeBaselineSummary,
  computeProjectHealthReport,
  computeRiskScore,
  computeWorkloadSummary,
  getRiskSeverity,
} from "./AdvancedPmEngine";
import {
  computeProjectProgressSummary,
  isTaskOverdue,
} from "./TaskMilestoneParser";

function mdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim() || "—";
}

export interface ProjectReportBundle {
  project: ProjectRecord;
  tasks: readonly TaskRecord[];
  milestones: readonly MilestoneRecord[];
  risks: readonly RiskRecord[];
  issues: readonly IssueRecord[];
  decisions: readonly DecisionRecord[];
  changeLog: readonly ChangeLogEntry[];
}

/**
 * 1. Project Status Report (Markdown)
 */
export function generateProjectStatusReport(
  bundle: ProjectReportBundle,
  todayIso: string = formatLocalDateToIso(new Date()),
): string {
  const { project, tasks, milestones, risks, issues, decisions, changeLog } =
    bundle;
  const progress = computeProjectProgressSummary(
    project,
    tasks,
    milestones,
    todayIso,
  );
  const health = computeProjectHealthReport(
    project,
    tasks,
    milestones,
    risks,
    issues,
    todayIso,
  );
  const baseline = computeBaselineSummary(tasks);
  const workload = computeWorkloadSummary(tasks, todayIso);
  const { flat: wbs } = buildWbsTree(tasks);

  const lines: string[] = [
    `# Project Status Report: ${project.name}`,
    "",
    `> Generated on **${todayIso}** · Project ID: \`${project.id}\``,
    "",
    "## Executive Summary",
    "",
    `- **Status**: ${project.status} · **Priority**: ${project.priority}${project.category ? ` · **Category**: ${project.category}` : ""}`,
    `- **Owner**: ${project.owner || "Unassigned"}`,
    `- **Schedule**: ${project.startDate ?? "Not set"} → ${project.endDate ?? "Not set"}`,
    `- **Effective Progress**: ${progress.effectiveProgress !== null ? `${progress.effectiveProgress}%` : "—"} (${progress.mode})`,
    `- **Health Score**: **${health.score}/100** (${health.level.toUpperCase()})`,
    `- **Tasks**: ${progress.completedTasks}/${progress.activeTasks} completed (${progress.overdueTasks} overdue, ${progress.blockedTasks} blocked)`,
    `- **Milestones**: ${progress.achievedMilestones}/${progress.totalMilestones} achieved (${progress.missedMilestones} missed)`,
    `- **Workload**: ${workload.totalActualHours}h actual / ${workload.totalEstimatedHours}h estimated (${workload.remainingEstimatedHours}h remaining)`,
    `- **Baseline**: ${baseline.baselinedTasks} tracked (${baseline.slippedCount} slipped, ${baseline.aheadCount} ahead, ${baseline.onBaselineCount} on baseline)`,
    "",
    "### Health Indicators",
    "",
    "| Dimension | Level | Summary |",
    "| --- | --- | --- |",
    `| Schedule | ${health.dimensions.schedule.level} | ${mdCell(health.dimensions.schedule.summary)} |`,
    `| Risks | ${health.dimensions.risks.level} | ${mdCell(health.dimensions.risks.summary)} |`,
    `| Issues | ${health.dimensions.issues.level} | ${mdCell(health.dimensions.issues.summary)} |`,
    `| Workload | ${health.dimensions.workload.level} | ${mdCell(health.dimensions.workload.summary)} |`,
    "",
    ...health.reasons.map((r) => `- ${r}`),
    "",
  ];

  if (wbs.length > 0) {
    lines.push(
      "## Work Breakdown Structure",
      "",
      "| WBS | Task | Status | Owner | Due | Progress | Est. (h) |",
      "| --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const node of wbs) {
      const indent = "↳ ".repeat(node.depth);
      lines.push(
        `| ${node.wbsCode} | ${mdCell(`${indent}${node.task.title}`)} | ${node.task.status} | ${mdCell(node.task.owner)} | ${node.task.dueDate ?? "—"} | ${node.rolledUpProgress}% | ${node.rolledUpEstimatedHours || "—"} |`,
      );
    }
    lines.push("");
  }

  const openRisks = risks.filter((r) => r.status !== "closed");
  lines.push("## Active Risks", "");
  if (openRisks.length === 0) {
    lines.push("_No active risks._", "");
  } else {
    lines.push(
      "| ID | Description | Prob | Impact | Score | Mitigation | Owner | Status |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const r of openRisks) {
      const score = computeRiskScore(r.probability, r.impact);
      lines.push(
        `| \`${r.id}\` | ${mdCell(r.description)} | ${r.probability} | ${r.impact} | ${score} (${getRiskSeverity(score)}) | ${mdCell(r.mitigation)} | ${mdCell(r.owner)} | ${r.status} |`,
      );
    }
    lines.push("");
  }

  const openIssues = issues.filter(
    (i) => i.status !== "resolved" && i.status !== "closed",
  );
  lines.push("## Open Issues", "");
  if (openIssues.length === 0) {
    lines.push("_No open issues._", "");
  } else {
    lines.push(
      "| ID | Title | Severity | Status | Owner | Reported |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const issue of openIssues) {
      lines.push(
        `| \`${issue.id}\` | ${mdCell(issue.title)} | ${issue.severity} | ${issue.status} | ${mdCell(issue.owner)} | ${issue.reportedDate ?? "—"} |`,
      );
    }
    lines.push("");
  }

  if (decisions.length > 0) {
    lines.push("## Key Decisions", "");
    for (const d of decisions.slice(-5)) {
      lines.push(
        `- **${d.date ?? "Undated"}** — ${d.title}${d.context ? ` (${d.context})` : ""}`,
      );
    }
    lines.push("");
  }

  if (changeLog.length > 0) {
    lines.push("## Recent Change Log", "");
    for (const entry of changeLog.slice(-5)) {
      lines.push(
        `- **${entry.date || "Undated"}** [${entry.category}] ${entry.summary}${entry.impact ? ` — _${entry.impact}_` : ""}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

/**
 * 2. Milestone Report (single project or portfolio)
 */
export function generateMilestoneReport(
  projects: readonly ProjectRecord[],
  milestones: readonly MilestoneRecord[],
  title = "Milestone Report",
  todayIso: string = formatLocalDateToIso(new Date()),
): string {
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const achieved = milestones.filter((m) => m.status === "achieved").length;
  const missed = milestones.filter((m) => m.status === "missed").length;
  const upcoming = milestones.length - achieved - missed;

  const lines: string[] = [
    `# ${title}`,
    "",
    `> Generated on **${todayIso}** · Total: **${milestones.length}** (${achieved} achieved, ${upcoming} planned/in-progress, ${missed} missed)`,
    "",
  ];

  if (milestones.length === 0) {
    lines.push("_No milestones found for the selected scope._", "");
    return lines.join("\n");
  }

  lines.push(
    "| Project | Milestone | Status | Planned | Actual | Variance | Deliverables |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );

  const sorted = [...milestones].sort((a, b) => {
    const dA = a.plannedDate ?? a.actualDate ?? "9999-12-31";
    const dB = b.plannedDate ?? b.actualDate ?? "9999-12-31";
    return dA.localeCompare(dB);
  });

  for (const ms of sorted) {
    let variance = "—";
    if (
      ms.plannedDate &&
      ms.actualDate &&
      isValidIsoDate(ms.plannedDate) &&
      isValidIsoDate(ms.actualDate)
    ) {
      const diff = diffIsoDays(ms.plannedDate, ms.actualDate);
      variance = diff === 0 ? "On time" : diff > 0 ? `+${diff}d` : `${diff}d`;
    } else if (
      ms.status !== "achieved" &&
      ms.plannedDate &&
      isValidIsoDate(ms.plannedDate)
    ) {
      const daysUntil = diffIsoDays(todayIso, ms.plannedDate);
      variance =
        daysUntil < 0
          ? `${Math.abs(daysUntil)}d past due`
          : daysUntil === 0
            ? "Due today"
            : `In ${daysUntil}d`;
    }

    lines.push(
      `| ${mdCell(projectNames.get(ms.projectId) ?? ms.projectId)} | ${mdCell(ms.title)} | ${ms.status} | ${ms.plannedDate ?? "—"} | ${ms.actualDate ?? "—"} | ${variance} | ${mdCell(ms.deliverables.join("; "))} |`,
    );
  }

  return lines.join("\n") + "\n";
}

/**
 * 3. Overdue Task Report (single project or portfolio)
 */
export function generateOverdueTaskReport(
  projects: readonly ProjectRecord[],
  tasks: readonly TaskRecord[],
  title = "Overdue Task Report",
  todayIso: string = formatLocalDateToIso(new Date()),
): string {
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const overdue = tasks
    .filter((t) => isTaskOverdue(t, todayIso) && t.dueDate)
    .map((task) => ({
      task,
      daysOverdue: diffIsoDays(task.dueDate!, todayIso),
    }))
    .sort((a, b) => b.daysOverdue - a.daysOverdue);

  const lines: string[] = [
    `# ${title}`,
    "",
    `> Generated on **${todayIso}** · Overdue tasks: **${overdue.length}**`,
    "",
  ];

  if (overdue.length === 0) {
    lines.push("_No overdue tasks found for the selected scope._", "");
    return lines.join("\n");
  }

  lines.push(
    "| Project | Task | Priority | Status | Owner | Due Date | Days Overdue | Progress | Est. (h) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const item of overdue) {
    const { task, daysOverdue } = item;
    lines.push(
      `| ${mdCell(projectNames.get(task.projectId) ?? task.projectId)} | ${mdCell(task.title)} | ${task.priority} | ${task.status} | ${mdCell(task.owner)} | ${task.dueDate} | ${daysOverdue}d | ${task.progress}% | ${task.estimatedHours ?? "—"} |`,
    );
  }

  return lines.join("\n") + "\n";
}

/**
 * 4. Risk Summary Report (single project or portfolio)
 */
export function generateRiskSummaryReport(
  projects: readonly ProjectRecord[],
  risks: readonly RiskRecord[],
  title = "Risk Summary Report",
  todayIso: string = formatLocalDateToIso(new Date()),
): string {
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const openCount = risks.filter((r) => r.status !== "closed").length;
  const criticalCount = risks.filter(
    (r) =>
      r.status !== "closed" &&
      getRiskSeverity(computeRiskScore(r.probability, r.impact)) === "critical",
  ).length;
  const highCount = risks.filter(
    (r) =>
      r.status !== "closed" &&
      getRiskSeverity(computeRiskScore(r.probability, r.impact)) === "high",
  ).length;

  const lines: string[] = [
    `# ${title}`,
    "",
    `> Generated on **${todayIso}** · Total risks: **${risks.length}** · Open: **${openCount}** (${criticalCount} critical, ${highCount} high)`,
    "",
  ];

  if (risks.length === 0) {
    lines.push("_No risks recorded for the selected scope._", "");
    return lines.join("\n");
  }

  const sorted = [...risks].sort((a, b) => {
    const sA = computeRiskScore(a.probability, a.impact);
    const sB = computeRiskScore(b.probability, b.impact);
    return sB - sA;
  });

  lines.push(
    "| Project | Risk ID | Description | Probability | Impact | Score | Mitigation | Owner | Status |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const r of sorted) {
    const score = computeRiskScore(r.probability, r.impact);
    lines.push(
      `| ${mdCell(projectNames.get(r.projectId) ?? r.projectId)} | \`${r.id}\` | ${mdCell(r.description)} | ${r.probability} | ${r.impact} | ${score} (${getRiskSeverity(score)}) | ${mdCell(r.mitigation)} | ${mdCell(r.owner)} | ${r.status} |`,
    );
  }

  return lines.join("\n") + "\n";
}

/**
 * 5. Project Completion Summary Report
 */
export function generateProjectCompletionReport(
  bundle: ProjectReportBundle,
  todayIso: string = formatLocalDateToIso(new Date()),
): string {
  const { project, tasks, milestones, risks, issues, decisions, changeLog } =
    bundle;
  const progress = computeProjectProgressSummary(
    project,
    tasks,
    milestones,
    todayIso,
  );
  const baseline = computeBaselineSummary(tasks);
  const workload = computeWorkloadSummary(tasks, todayIso);
  const cancelledTasks = tasks.filter((t) => t.status === "cancelled").length;
  const closedRisks = risks.filter((r) => r.status === "closed").length;
  const resolvedIssues = issues.filter(
    (i) => i.status === "resolved" || i.status === "closed",
  ).length;

  const lines: string[] = [
    `# Project Completion Summary: ${project.name}`,
    "",
    `> Generated on **${todayIso}** · Project ID: \`${project.id}\``,
    "",
    "## Delivery Overview",
    "",
    `- **Final Status**: ${project.status}`,
    `- **Owner**: ${project.owner || "Unassigned"}`,
    `- **Planned Window**: ${project.startDate ?? "Not set"} → ${project.endDate ?? "Not set"}`,
    `- **Completion Rate**: ${progress.effectiveProgress !== null ? `${progress.effectiveProgress}%` : "—"} (${progress.completedTasks}/${progress.activeTasks} active tasks completed, ${cancelledTasks} cancelled)`,
    `- **Milestones Achieved**: ${progress.achievedMilestones}/${progress.totalMilestones} (${progress.missedMilestones} missed)`,
    `- **Effort Summary**: ${workload.totalActualHours}h actual vs. ${workload.totalEstimatedHours}h estimated (variance: ${workload.varianceHours >= 0 ? "+" : ""}${workload.varianceHours}h)`,
    `- **Baseline Performance**: ${baseline.baselinedTasks} tracked tasks · Avg variance: ${baseline.averageVarianceDays !== null ? `${baseline.averageVarianceDays >= 0 ? "+" : ""}${baseline.averageVarianceDays}d` : "—"}`,
    `- **Risk & Issue Closure**: ${closedRisks}/${risks.length} risks closed · ${resolvedIssues}/${issues.length} issues resolved`,
    "",
    "## Workload Breakdown by Owner",
    "",
  ];

  if (workload.byOwner.length === 0) {
    lines.push("_No task workload data recorded._", "");
  } else {
    lines.push(
      "| Owner | Tasks | Estimated (h) | Actual (h) | Remaining (h) |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const row of workload.byOwner) {
      lines.push(
        `| ${mdCell(row.owner)} | ${row.totalTasks} | ${row.estimatedHours} | ${row.actualHours} | ${row.remainingHours} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Decisions Recorded", "");
  if (decisions.length === 0) {
    lines.push("_No decisions recorded._", "");
  } else {
    for (const d of decisions) {
      lines.push(
        `- **${d.date ?? "Undated"}** (\`${d.id}\`): ${d.title}${d.context ? ` — ${d.context}` : ""}`,
      );
    }
    lines.push("");
  }

  lines.push("## Change Log History", "");
  if (changeLog.length === 0) {
    lines.push("_No change log entries recorded._", "");
  } else {
    for (const entry of changeLog) {
      lines.push(
        `- **${entry.date || "Undated"}** [${entry.category}] ${entry.summary}${entry.impact ? ` (Impact: ${entry.impact})` : ""}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}
