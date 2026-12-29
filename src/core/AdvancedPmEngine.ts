import type {
  HealthLevel,
  IssueRecord,
  MilestoneRecord,
  ProjectRecord,
  RiskImpact,
  RiskProbability,
  RiskRecord,
  TaskRecord,
} from "../models/types";
import {
  compareIsoDates,
  diffIsoDays,
  formatLocalDateToIso,
  isValidIsoDate,
} from "../utils/dates";
import {
  computeProjectProgressSummary,
  isTaskOverdue,
} from "./TaskMilestoneParser";

// ============================================================================
// Work Breakdown Structure (WBS) & Task Hierarchy
// ============================================================================

export interface WbsNode {
  task: TaskRecord;
  wbsCode: string;
  depth: number;
  children: WbsNode[];
  descendantCount: number;
  rolledUpProgress: number;
  rolledUpEstimatedHours: number;
  rolledUpActualHours: number;
  baselineVarianceDays: number | null;
}

/**
 * Organizes project tasks into a deterministic, cycle-safe hierarchical Work
 * Breakdown Structure (WBS) with hierarchical codes (`1`, `1.1`, `1.2`, ...),
 * rolled-up progress, rolled-up effort hours, and baseline variance.
 */
export function buildWbsTree(tasks: readonly TaskRecord[]): {
  roots: WbsNode[];
  flat: WbsNode[];
} {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const childrenMap = new Map<string, TaskRecord[]>();
  const rootTasks: TaskRecord[] = [];

  for (const task of tasks) {
    const parentId = task.parentTaskId ?? null;
    if (
      parentId &&
      parentId !== task.id &&
      byId.has(parentId) &&
      !hasAncestorCycle(byId, task.id, parentId)
    ) {
      const siblings = childrenMap.get(parentId) ?? [];
      siblings.push(task);
      childrenMap.set(parentId, siblings);
    } else {
      rootTasks.push(task);
    }
  }

  const visited = new Set<string>();
  const flat: WbsNode[] = [];

  const buildNode = (
    task: TaskRecord,
    code: string,
    depth: number,
  ): WbsNode => {
    visited.add(task.id);
    const directChildren = (childrenMap.get(task.id) ?? []).filter(
      (child) => !visited.has(child.id),
    );
    const childNodes = directChildren.map((child, idx) =>
      buildNode(child, `${code}.${idx + 1}`, depth + 1),
    );

    let descendantCount = childNodes.length;
    let rolledEst = task.estimatedHours ?? 0;
    let rolledAct = task.actualHours ?? 0;
    for (const c of childNodes) {
      descendantCount += c.descendantCount;
      rolledEst += c.rolledUpEstimatedHours;
      rolledAct += c.rolledUpActualHours;
    }

    const activeChildNodes = childNodes.filter(
      (c) => c.task.status !== "cancelled",
    );
    const rolledUpProgress =
      activeChildNodes.length > 0
        ? Math.round(
            activeChildNodes.reduce((sum, c) => sum + c.rolledUpProgress, 0) /
              activeChildNodes.length,
          )
        : task.status === "done"
          ? 100
          : task.progress;

    const baselineVarianceDays = computeTaskBaselineVarianceDays(task);

    const node: WbsNode = {
      task,
      wbsCode: code,
      depth,
      children: childNodes,
      descendantCount,
      rolledUpProgress,
      rolledUpEstimatedHours: Math.round(rolledEst * 100) / 100,
      rolledUpActualHours: Math.round(rolledAct * 100) / 100,
      baselineVarianceDays,
    };
    return node;
  };

  const roots = rootTasks.map((root, idx) =>
    buildNode(root, String(idx + 1), 0),
  );

  // Pre-order flatten for crisp table rendering
  const traverse = (nodes: readonly WbsNode[]) => {
    for (const node of nodes) {
      flat.push(node);
      traverse(node.children);
    }
  };
  traverse(roots);

  return { roots, flat };
}

function hasAncestorCycle(
  byId: ReadonlyMap<string, TaskRecord>,
  taskId: string,
  parentId: string,
): boolean {
  let cursor: string | null = parentId;
  const seen = new Set<string>([taskId]);
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentTaskId ?? null;
  }
  return false;
}

// ============================================================================
// Baseline Tracking & Schedule Variance
// ============================================================================

export function computeTaskBaselineVarianceDays(
  task: TaskRecord,
): number | null {
  const actualEnd = task.dueDate ?? task.startDate;
  const baselineEnd = task.baselineDueDate ?? task.baselineStartDate;
  if (
    !actualEnd ||
    !baselineEnd ||
    !isValidIsoDate(actualEnd) ||
    !isValidIsoDate(baselineEnd)
  ) {
    return null;
  }
  return diffIsoDays(baselineEnd, actualEnd);
}

export interface BaselineSummary {
  baselinedTasks: number;
  onBaselineCount: number;
  aheadCount: number;
  slippedCount: number;
  averageVarianceDays: number | null;
  maxSlipDays: number;
}

export function computeBaselineSummary(
  tasks: readonly TaskRecord[],
): BaselineSummary {
  let baselinedTasks = 0;
  let onBaselineCount = 0;
  let aheadCount = 0;
  let slippedCount = 0;
  let varianceSum = 0;
  let maxSlipDays = 0;

  for (const task of tasks) {
    if (task.status === "cancelled") continue;
    const variance = computeTaskBaselineVarianceDays(task);
    if (variance === null) continue;
    baselinedTasks += 1;
    varianceSum += variance;
    if (variance === 0) {
      onBaselineCount += 1;
    } else if (variance < 0) {
      aheadCount += 1;
    } else {
      slippedCount += 1;
      maxSlipDays = Math.max(maxSlipDays, variance);
    }
  }

  return {
    baselinedTasks,
    onBaselineCount,
    aheadCount,
    slippedCount,
    averageVarianceDays:
      baselinedTasks > 0
        ? Math.round((varianceSum / baselinedTasks) * 10) / 10
        : null,
    maxSlipDays,
  };
}

// ============================================================================
// Risk Scoring & Exposure
// ============================================================================

const PROBABILITY_WEIGHT: Record<RiskProbability, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const IMPACT_WEIGHT: Record<RiskImpact, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function computeRiskScore(
  probability: RiskProbability,
  impact: RiskImpact,
): number {
  return PROBABILITY_WEIGHT[probability] * IMPACT_WEIGHT[impact];
}

export function getRiskSeverity(
  score: number,
): "low" | "medium" | "high" | "critical" {
  if (score >= 9) return "critical";
  if (score >= 6) return "high";
  if (score >= 3) return "medium";
  return "low";
}

// ============================================================================
// Workload Estimation
// ============================================================================

export interface OwnerWorkloadRow {
  owner: string;
  totalTasks: number;
  openTasks: number;
  overdueTasks: number;
  estimatedHours: number;
  actualHours: number;
  remainingHours: number;
}

export interface WorkloadSummary {
  totalEstimatedHours: number;
  totalActualHours: number;
  remainingEstimatedHours: number;
  varianceHours: number;
  unestimatedOpenTasks: number;
  unassignedOpenTasks: number;
  byOwner: OwnerWorkloadRow[];
}

export function computeWorkloadSummary(
  tasks: readonly TaskRecord[],
  todayIso: string = formatLocalDateToIso(new Date()),
): WorkloadSummary {
  let totalEstimatedHours = 0;
  let totalActualHours = 0;
  let remainingEstimatedHours = 0;
  let unestimatedOpenTasks = 0;
  let unassignedOpenTasks = 0;

  const ownerMap = new Map<string, OwnerWorkloadRow>();

  for (const task of tasks) {
    if (task.status === "cancelled") continue;

    const est = task.estimatedHours ?? 0;
    const act = task.actualHours ?? 0;
    const isOpen = task.status !== "done";
    const remaining = isOpen ? Math.max(0, est * (1 - task.progress / 100)) : 0;
    const overdue = isTaskOverdue(task, todayIso);

    totalEstimatedHours += est;
    totalActualHours += act;
    remainingEstimatedHours += remaining;

    if (isOpen && task.estimatedHours == null) {
      unestimatedOpenTasks += 1;
    }
    if (isOpen && task.owner.trim().length === 0) {
      unassignedOpenTasks += 1;
    }

    const ownerLabel = task.owner.trim() || "Unassigned";
    const key = ownerLabel.toLowerCase();
    const row = ownerMap.get(key) ?? {
      owner: ownerLabel,
      totalTasks: 0,
      openTasks: 0,
      overdueTasks: 0,
      estimatedHours: 0,
      actualHours: 0,
      remainingHours: 0,
    };

    row.totalTasks += 1;
    if (isOpen) row.openTasks += 1;
    if (overdue) row.overdueTasks += 1;
    row.estimatedHours += est;
    row.actualHours += act;
    row.remainingHours += remaining;
    ownerMap.set(key, row);
  }

  const byOwner = Array.from(ownerMap.values())
    .map((r) => ({
      ...r,
      estimatedHours: round2(r.estimatedHours),
      actualHours: round2(r.actualHours),
      remainingHours: round2(r.remainingHours),
    }))
    .sort((a, b) => {
      if (a.owner === "Unassigned") return 1;
      if (b.owner === "Unassigned") return -1;
      return b.remainingHours - a.remainingHours || b.openTasks - a.openTasks;
    });

  return {
    totalEstimatedHours: round2(totalEstimatedHours),
    totalActualHours: round2(totalActualHours),
    remainingEstimatedHours: round2(remainingEstimatedHours),
    varianceHours: round2(totalActualHours - totalEstimatedHours),
    unestimatedOpenTasks,
    unassignedOpenTasks,
    byOwner,
  };
}

// ============================================================================
// Multi-Dimensional Project Health Indicators
// ============================================================================

export interface HealthDimension {
  label: string;
  level: HealthLevel;
  summary: string;
}

export interface ProjectHealthReport {
  score: number;
  level: HealthLevel;
  dimensions: {
    schedule: HealthDimension;
    risks: HealthDimension;
    issues: HealthDimension;
    workload: HealthDimension;
  };
  reasons: string[];
}

export function computeProjectHealthReport(
  project: ProjectRecord,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  risks: readonly RiskRecord[],
  issues: readonly IssueRecord[],
  todayIso: string = formatLocalDateToIso(new Date()),
): ProjectHealthReport {
  const progress = computeProjectProgressSummary(
    project,
    tasks,
    milestones,
    todayIso,
  );
  const baseline = computeBaselineSummary(tasks);
  const workload = computeWorkloadSummary(tasks, todayIso);

  const reasons: string[] = [];
  let penalty = 0;

  // 1. Schedule dimension
  let scheduleLevel: HealthLevel = "healthy";
  const isPastEnd =
    project.endDate !== null &&
    isValidIsoDate(project.endDate) &&
    compareIsoDates(project.endDate, todayIso) < 0 &&
    project.status.toLowerCase() !== "completed" &&
    project.status.toLowerCase() !== "archived";

  if (isPastEnd) {
    scheduleLevel = "critical";
    penalty += 35;
    reasons.push(`Project end date (${project.endDate}) has passed.`);
  } else if (progress.overdueTasks >= 3 || progress.missedMilestones > 0) {
    scheduleLevel = "at-risk";
    penalty += 25;
    if (progress.overdueTasks > 0) {
      reasons.push(`${progress.overdueTasks} overdue task(s).`);
    }
    if (progress.missedMilestones > 0) {
      reasons.push(`${progress.missedMilestones} missed milestone(s).`);
    }
  } else if (progress.overdueTasks > 0 || baseline.slippedCount > 0) {
    scheduleLevel = "watch";
    penalty += 12;
    if (progress.overdueTasks > 0) {
      reasons.push(`${progress.overdueTasks} overdue task(s).`);
    }
    if (baseline.slippedCount > 0) {
      reasons.push(
        `${baseline.slippedCount} task(s) slipped past baseline (max +${baseline.maxSlipDays}d).`,
      );
    }
  }

  const scheduleSummary =
    scheduleLevel === "healthy"
      ? "On schedule"
      : isPastEnd
        ? "Past target end date"
        : `${progress.overdueTasks} overdue · ${baseline.slippedCount} slipped`;

  // 2. Risks dimension
  const openRisks = risks.filter((r) => r.status !== "closed");
  const criticalRisks = openRisks.filter(
    (r) =>
      getRiskSeverity(computeRiskScore(r.probability, r.impact)) === "critical",
  );
  const highRisks = openRisks.filter(
    (r) =>
      getRiskSeverity(computeRiskScore(r.probability, r.impact)) === "high",
  );

  let risksLevel: HealthLevel = "healthy";
  if (criticalRisks.length > 0) {
    risksLevel = "critical";
    penalty += Math.min(30, 18 + criticalRisks.length * 6);
    reasons.push(`${criticalRisks.length} open critical risk(s).`);
  } else if (highRisks.length >= 2) {
    risksLevel = "at-risk";
    penalty += 18;
    reasons.push(`${highRisks.length} open high-exposure risks.`);
  } else if (highRisks.length === 1 || openRisks.length >= 3) {
    risksLevel = "watch";
    penalty += 8;
    reasons.push(`${openRisks.length} open risk(s) being tracked.`);
  }

  const risksSummary =
    openRisks.length === 0
      ? "No open risks"
      : `${openRisks.length} open (${criticalRisks.length} critical, ${highRisks.length} high)`;

  // 3. Issues dimension
  const openIssues = issues.filter(
    (i) => i.status !== "resolved" && i.status !== "closed",
  );
  const criticalIssues = openIssues.filter((i) => i.severity === "critical");
  const highIssues = openIssues.filter((i) => i.severity === "high");

  let issuesLevel: HealthLevel = "healthy";
  if (criticalIssues.length > 0) {
    issuesLevel = "critical";
    penalty += Math.min(30, 20 + criticalIssues.length * 5);
    reasons.push(`${criticalIssues.length} open critical issue(s).`);
  } else if (highIssues.length > 0) {
    issuesLevel = "at-risk";
    penalty += 15;
    reasons.push(`${highIssues.length} open high-severity issue(s).`);
  } else if (openIssues.length >= 3) {
    issuesLevel = "watch";
    penalty += 8;
    reasons.push(`${openIssues.length} open issue(s).`);
  }

  const issuesSummary =
    openIssues.length === 0
      ? "No open issues"
      : `${openIssues.length} open (${criticalIssues.length} critical, ${highIssues.length} high)`;

  // 4. Workload dimension
  let workloadLevel: HealthLevel = "healthy";
  const overrunRatio =
    workload.totalEstimatedHours > 0
      ? workload.totalActualHours / workload.totalEstimatedHours
      : 0;

  if (overrunRatio > 1.25) {
    workloadLevel = "at-risk";
    penalty += 15;
    reasons.push(
      `Actual effort (${workload.totalActualHours}h) exceeds estimate (${workload.totalEstimatedHours}h) by ${Math.round((overrunRatio - 1) * 100)}%.`,
    );
  } else if (overrunRatio > 1.05 || workload.unassignedOpenTasks >= 3) {
    workloadLevel = "watch";
    penalty += 7;
    if (workload.unassignedOpenTasks >= 3) {
      reasons.push(`${workload.unassignedOpenTasks} open tasks have no owner.`);
    }
  }

  const workloadSummary =
    workload.totalEstimatedHours > 0
      ? `${workload.totalActualHours}h / ${workload.totalEstimatedHours}h est.`
      : `${workload.unassignedOpenTasks} unassigned open`;

  const criticalDims = [
    scheduleLevel,
    risksLevel,
    issuesLevel,
    workloadLevel,
  ].filter((d) => d === "critical").length;

  const score = Math.max(0, Math.min(100, 100 - penalty));
  let level: HealthLevel;
  if (score < 40 || criticalDims >= 2) {
    level = "critical";
  } else if (score >= 80 && criticalDims === 0) {
    level = "healthy";
  } else if (score >= 60 && criticalDims === 0) {
    level = "watch";
  } else {
    level = "at-risk";
  }

  if (reasons.length === 0) {
    reasons.push(
      "Schedule, risks, issues, and workload are within healthy thresholds.",
    );
  }

  return {
    score,
    level,
    dimensions: {
      schedule: {
        label: "Schedule",
        level: scheduleLevel,
        summary: scheduleSummary,
      },
      risks: { label: "Risks", level: risksLevel, summary: risksSummary },
      issues: { label: "Issues", level: issuesLevel, summary: issuesSummary },
      workload: {
        label: "Workload",
        level: workloadLevel,
        summary: workloadSummary,
      },
    },
    reasons,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
