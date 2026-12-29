import type {
  DecisionRecord,
  MilestoneRecord,
  PortfolioFilter,
  PortfolioGroupBy,
  PortfolioScale,
  ProjectForgeSettings,
  ProjectProgressSummary,
  ProjectRecord,
  ProjectScheduleHealth,
  ProjectSortOptions,
  StatusPhase,
  StatusWorkflowStep,
  TaskRecord,
} from "../models/types";
import { inferDefaultStatusPhase } from "../settings/defaults";
import {
  addIsoDays,
  compareIsoDates,
  diffIsoDays,
  formatLocalDateToIso,
  getIsoDayOfWeek,
  getIsoWeekNumber,
  isValidIsoDate,
  parseIsoDate,
} from "../utils/dates";
import {
  computeProjectProgressSummary,
  isTaskOverdue,
} from "./TaskMilestoneParser";

export const PORTFOLIO_ROW_HEIGHT = 44;
export const PORTFOLIO_GROUP_ROW_HEIGHT = 30;
export const PORTFOLIO_MIN_ZOOM = 0.5;
export const PORTFOLIO_MAX_ZOOM = 2.5;

const BASE_PX_PER_DAY: Record<PortfolioScale, number> = {
  week: 16,
  month: 5.5,
  quarter: 2.6,
};

const SCALE_PADDING_DAYS: Record<PortfolioScale, number> = {
  week: 14,
  month: 28,
  quarter: 45,
};

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * Resolves the semantic workflow phase for a project status using the
 * user's configured `statusWorkflow`, falling back to sensible inference.
 */
export function resolveStatusPhase(
  status: string,
  workflow: readonly StatusWorkflowStep[],
): StatusPhase {
  const lower = status.trim().toLowerCase();
  const match = workflow.find(
    (step) => step.status.trim().toLowerCase() === lower,
  );
  return match ? match.phase : inferDefaultStatusPhase(status);
}

/**
 * Returns configured next workflow transitions for a project status.
 */
export function getNextWorkflowStatuses(
  status: string,
  workflow: readonly StatusWorkflowStep[],
): string[] {
  const lower = status.trim().toLowerCase();
  const match = workflow.find(
    (step) => step.status.trim().toLowerCase() === lower,
  );
  return match ? [...match.nextStatuses] : [];
}

export interface PortfolioFacets {
  statuses: string[];
  priorities: string[];
  categories: string[];
  owners: string[];
  tags: string[];
}

/**
 * Collects unique filter facet options combining configured settings with
 * any ad-hoc values discovered in project frontmatter.
 */
export function collectPortfolioFacets(
  projects: readonly ProjectRecord[],
  settings: Pick<
    ProjectForgeSettings,
    "availableStatuses" | "availablePriorities" | "availableCategories"
  >,
): PortfolioFacets {
  const statuses = mergeUnique(
    settings.availableStatuses,
    projects.map((p) => p.status),
  );
  const priorities = mergeUnique(
    settings.availablePriorities,
    projects.map((p) => p.priority),
  );
  const categories = mergeUnique(
    settings.availableCategories,
    projects.map((p) => p.category),
  );
  const owners = mergeUnique(
    [],
    projects.map((p) => p.owner),
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const tags = mergeUnique(
    [],
    projects.flatMap((p) => p.tags),
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  return { statuses, priorities, categories, owners, tags };
}

export interface PortfolioProjectMetrics {
  project: ProjectRecord;
  progressSummary: ProjectProgressSummary;
  effectiveProgress: number | null;
  scheduleElapsedPercent: number | null;
  statusPhase: StatusPhase;
  health: ProjectScheduleHealth;
  isAtRisk: boolean;
  upcomingMilestoneCount: number;
  pastDueMilestoneCount: number;
  nextMilestoneDate: string | null;
  startDate: string | null;
  endDate: string | null;
  dateSource: "explicit" | "inferred" | "none";
}

/**
 * Computes consistent, derived metrics for every project in the portfolio
 * using the exact same `computeProjectProgressSummary` policy as the single
 * Project Dashboard.
 */
export function buildPortfolioProjectMetrics(
  projects: readonly ProjectRecord[],
  tasksByProject: ReadonlyMap<string, readonly TaskRecord[]>,
  milestonesByProject: ReadonlyMap<string, readonly MilestoneRecord[]>,
  workflow: readonly StatusWorkflowStep[],
  todayIso: string = formatLocalDateToIso(new Date()),
  upcomingWindowDays = 30,
): PortfolioProjectMetrics[] {
  const horizonIso = addIsoDays(todayIso, Math.max(1, upcomingWindowDays));

  return projects.map((project) => {
    const tasks = tasksByProject.get(project.id) ?? [];
    const milestones = milestonesByProject.get(project.id) ?? [];
    const progressSummary = computeProjectProgressSummary(
      project,
      tasks,
      milestones,
      todayIso,
    );
    const statusPhase = resolveStatusPhase(project.status, workflow);
    const isClosed = statusPhase === "completed" || statusPhase === "archived";

    // Resolve explicit or inferred date span for Portfolio Timeline
    const { startDate, endDate, dateSource } = resolvePortfolioProjectSpan(
      project,
      tasks,
      milestones,
    );

    const scheduleElapsedPercent = computeScheduleElapsedPercent(
      startDate,
      endDate,
      todayIso,
    );

    // Upcoming & past-due unachieved milestones
    let upcomingMilestoneCount = 0;
    let pastDueMilestoneCount = 0;
    let nextMilestoneDate: string | null = null;

    for (const ms of milestones) {
      if (ms.status === "achieved") {
        continue;
      }
      if (!ms.plannedDate || !isValidIsoDate(ms.plannedDate)) {
        continue;
      }
      if (compareIsoDates(ms.plannedDate, todayIso) < 0) {
        pastDueMilestoneCount += 1;
      } else if (compareIsoDates(ms.plannedDate, horizonIso) <= 0) {
        upcomingMilestoneCount += 1;
      }
      if (
        compareIsoDates(ms.plannedDate, todayIso) >= 0 &&
        (nextMilestoneDate === null ||
          compareIsoDates(ms.plannedDate, nextMilestoneDate) < 0)
      ) {
        nextMilestoneDate = ms.plannedDate;
      }
    }

    const isPastEndDate =
      !isClosed && endDate !== null && compareIsoDates(endDate, todayIso) < 0;

    let health: ProjectScheduleHealth;
    if (isClosed) {
      health = "completed";
    } else if (isPastEndDate) {
      health = "overdue";
    } else if (
      progressSummary.overdueTasks > 0 ||
      progressSummary.missedMilestones > 0 ||
      pastDueMilestoneCount > 0
    ) {
      health = "at-risk";
    } else if (
      scheduleElapsedPercent !== null &&
      progressSummary.effectiveProgress !== null &&
      scheduleElapsedPercent - progressSummary.effectiveProgress >= 20
    ) {
      health = "behind";
    } else if (!startDate && !endDate) {
      health = "unscheduled";
    } else {
      health = "on-track";
    }

    const isAtRisk =
      health === "overdue" || health === "at-risk" || health === "behind";

    return {
      project,
      progressSummary,
      effectiveProgress: progressSummary.effectiveProgress,
      scheduleElapsedPercent,
      statusPhase,
      health,
      isAtRisk,
      upcomingMilestoneCount,
      pastDueMilestoneCount,
      nextMilestoneDate,
      startDate,
      endDate,
      dateSource,
    };
  });
}

export function resolvePortfolioProjectSpan(
  project: ProjectRecord,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
): {
  startDate: string | null;
  endDate: string | null;
  dateSource: "explicit" | "inferred" | "none";
} {
  const explicitStart =
    project.startDate && isValidIsoDate(project.startDate)
      ? project.startDate
      : null;
  const explicitEnd =
    project.endDate && isValidIsoDate(project.endDate) ? project.endDate : null;

  if (explicitStart && explicitEnd) {
    return compareIsoDates(explicitEnd, explicitStart) >= 0
      ? {
          startDate: explicitStart,
          endDate: explicitEnd,
          dateSource: "explicit",
        }
      : {
          startDate: explicitEnd,
          endDate: explicitStart,
          dateSource: "explicit",
        };
  }

  if (explicitStart) {
    // Do not fabricate endDate = startDate (which would falsely flag active
    // projects as overdue the next day). Use latest task/milestone date if later.
    const candidateEnds: string[] = [];
    for (const task of tasks) {
      if (task.dueDate && isValidIsoDate(task.dueDate)) {
        candidateEnds.push(task.dueDate);
      }
    }
    for (const ms of milestones) {
      const d = ms.plannedDate ?? ms.actualDate;
      if (d && isValidIsoDate(d)) {
        candidateEnds.push(d);
      }
    }
    candidateEnds.sort(compareIsoDates);
    const latest = candidateEnds[candidateEnds.length - 1] ?? null;
    return {
      startDate: explicitStart,
      endDate:
        latest && compareIsoDates(latest, explicitStart) >= 0 ? latest : null,
      dateSource: "explicit",
    };
  }
  if (explicitEnd) {
    return {
      startDate: explicitEnd,
      endDate: explicitEnd,
      dateSource: "explicit",
    };
  }

  // Fallback: infer timeline bounds from tasks and milestones if present
  const dates: string[] = [];
  for (const task of tasks) {
    if (task.startDate && isValidIsoDate(task.startDate)) {
      dates.push(task.startDate);
    }
    if (task.dueDate && isValidIsoDate(task.dueDate)) {
      dates.push(task.dueDate);
    }
  }
  for (const ms of milestones) {
    const d = ms.plannedDate ?? ms.actualDate;
    if (d && isValidIsoDate(d)) {
      dates.push(d);
    }
  }

  if (dates.length === 0) {
    return { startDate: null, endDate: null, dateSource: "none" };
  }

  dates.sort(compareIsoDates);
  return {
    startDate: dates[0]!,
    endDate: dates[dates.length - 1]!,
    dateSource: "inferred",
  };
}

export function computeScheduleElapsedPercent(
  startDate: string | null,
  endDate: string | null,
  todayIso: string,
): number | null {
  if (!startDate || !endDate) {
    return null;
  }
  const totalDays = diffIsoDays(startDate, endDate);
  if (totalDays <= 0) {
    return compareIsoDates(todayIso, endDate) >= 0 ? 100 : 0;
  }
  const elapsed = diffIsoDays(startDate, todayIso);
  if (elapsed <= 0) return 0;
  if (elapsed >= totalDays) return 100;
  return Math.round((elapsed / totalDays) * 100);
}

/**
 * Consistent filtering and sorting pipeline for Portfolio metrics, aligned
 * with `filterAndSortProjects` plus portfolio-specific filters (category,
 * overdue tasks, at-risk status, upcoming milestones, and deep task/milestone search).
 */
export function filterAndSortPortfolioMetrics(
  metrics: readonly PortfolioProjectMetrics[],
  filter: PortfolioFilter = {},
  sort: ProjectSortOptions = { field: "name", direction: "asc" },
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
  statusOrder: readonly string[] = [
    "planned",
    "active",
    "on-hold",
    "completed",
    "archived",
  ],
  tasksByProject?: ReadonlyMap<string, readonly TaskRecord[]>,
  milestonesByProject?: ReadonlyMap<string, readonly MilestoneRecord[]>,
): PortfolioProjectMetrics[] {
  const search = filter.search?.trim().toLowerCase() ?? "";
  const statusFilter = filter.status?.trim() ?? "";
  const priorityFilter = filter.priority?.trim() ?? "";
  const categoryFilter = filter.category?.trim() ?? "";
  const tagFilter = filter.tag?.trim().toLowerCase() ?? "";
  const ownerFilter = filter.owner?.trim().toLowerCase() ?? "";

  const filtered = metrics.filter((item) => {
    const { project } = item;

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

    if (tagFilter && tagFilter !== "all") {
      const hasTag = project.tags.some(
        (tag) => tag.toLowerCase() === tagFilter,
      );
      if (!hasTag) {
        return false;
      }
    }

    if (ownerFilter && ownerFilter !== "all") {
      if (!project.owner.toLowerCase().includes(ownerFilter)) {
        return false;
      }
    }

    if (filter.overdueOnly && item.progressSummary.overdueTasks === 0) {
      return false;
    }

    if (filter.atRiskOnly && !item.isAtRisk) {
      return false;
    }

    if (
      filter.upcomingMilestonesOnly &&
      item.upcomingMilestoneCount === 0 &&
      item.pastDueMilestoneCount === 0
    ) {
      return false;
    }

    if (search) {
      const parts: string[] = [
        project.name,
        project.description,
        project.category,
        project.id,
        project.owner,
        project.status,
        project.priority,
        project.filePath,
        ...project.tags,
      ];

      const tasks = tasksByProject?.get(project.id);
      if (tasks) {
        for (const t of tasks) {
          parts.push(t.title, t.owner);
        }
      }
      const milestones = milestonesByProject?.get(project.id);
      if (milestones) {
        for (const m of milestones) {
          parts.push(m.title);
        }
      }

      if (!parts.join(" ").toLowerCase().includes(search)) {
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
        comparison = a.project.name.localeCompare(b.project.name, undefined, {
          sensitivity: "base",
        });
        break;
      case "category": {
        const catA = a.project.category || "\uffff";
        const catB = b.project.category || "\uffff";
        comparison = catA.localeCompare(catB, undefined, {
          sensitivity: "base",
        });
        break;
      }
      case "status": {
        const idxA = statusOrder.indexOf(a.project.status);
        const idxB = statusOrder.indexOf(b.project.status);
        comparison =
          idxA !== -1 && idxB !== -1
            ? idxA - idxB
            : a.project.status.localeCompare(b.project.status);
        break;
      }
      case "priority": {
        const idxA = priorityOrder.indexOf(a.project.priority);
        const idxB = priorityOrder.indexOf(b.project.priority);
        comparison =
          idxA !== -1 && idxB !== -1
            ? idxA - idxB
            : a.project.priority.localeCompare(b.project.priority);
        break;
      }
      case "startDate":
        comparison = compareNullableDates(a.startDate, b.startDate);
        break;
      case "endDate":
        comparison = compareNullableDates(a.endDate, b.endDate);
        break;
      case "progress": {
        const progA = a.effectiveProgress ?? -1;
        const progB = b.effectiveProgress ?? -1;
        comparison = progA - progB;
        break;
      }
      case "updated":
        comparison = a.project.modifiedAt - b.project.modifiedAt;
        break;
    }

    if (comparison === 0) {
      return a.project.name.localeCompare(b.project.name, undefined, {
        sensitivity: "base",
      });
    }
    return comparison * multiplier;
  });
}

export interface PortfolioGroup {
  key: string;
  label: string;
  items: PortfolioProjectMetrics[];
  averageProgress: number | null;
  overdueTasks: number;
  upcomingMilestones: number;
  atRiskCount: number;
}

/**
 * Groups portfolio project metrics by status, category, priority, owner, or tag,
 * calculating derived aggregate indicators per group.
 */
export function groupPortfolioMetrics(
  metrics: readonly PortfolioProjectMetrics[],
  groupBy: PortfolioGroupBy,
  statusOrder: readonly string[] = [
    "planned",
    "active",
    "on-hold",
    "completed",
    "archived",
  ],
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
): PortfolioGroup[] {
  if (groupBy === "none") {
    return [buildGroup("all", "All projects", [...metrics])];
  }

  const buckets = new Map<
    string,
    { label: string; items: PortfolioProjectMetrics[] }
  >();

  const pushToBucket = (
    key: string,
    label: string,
    item: PortfolioProjectMetrics,
  ) => {
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      buckets.set(key, { label, items: [item] });
    }
  };

  for (const item of metrics) {
    switch (groupBy) {
      case "status": {
        const label = item.project.status || "Unspecified";
        pushToBucket(label.toLowerCase(), label, item);
        break;
      }
      case "category": {
        const label = item.project.category || "Uncategorized";
        pushToBucket(label.toLowerCase(), label, item);
        break;
      }
      case "priority": {
        const label = item.project.priority || "Unspecified";
        pushToBucket(label.toLowerCase(), label, item);
        break;
      }
      case "owner": {
        const label = item.project.owner || "Unassigned";
        pushToBucket(label.toLowerCase(), label, item);
        break;
      }
      case "tag": {
        if (item.project.tags.length === 0) {
          pushToBucket("__untagged__", "Untagged", item);
        } else {
          for (const tag of item.project.tags) {
            pushToBucket(tag.toLowerCase(), `#${tag}`, item);
          }
        }
        break;
      }
    }
  }

  const statusOrderLower = statusOrder.map((s) => s.toLowerCase());
  const priorityOrderLower = priorityOrder.map((p) => p.toLowerCase());

  const sortedEntries = Array.from(buckets.entries()).sort(
    ([keyA, a], [keyB, b]) => {
      if (groupBy === "status") {
        const iA = statusOrderLower.indexOf(keyA);
        const iB = statusOrderLower.indexOf(keyB);
        if (iA !== -1 && iB !== -1) return iA - iB;
        if (iA !== -1) return -1;
        if (iB !== -1) return 1;
      } else if (groupBy === "priority") {
        // Highest priority first for portfolio executive overview
        const iA = priorityOrderLower.indexOf(keyA);
        const iB = priorityOrderLower.indexOf(keyB);
        if (iA !== -1 && iB !== -1) return iB - iA;
        if (iA !== -1) return -1;
        if (iB !== -1) return 1;
      } else if (groupBy === "category") {
        if (keyA === "uncategorized") return 1;
        if (keyB === "uncategorized") return -1;
      } else if (groupBy === "owner") {
        if (keyA === "unassigned") return 1;
        if (keyB === "unassigned") return -1;
      } else if (groupBy === "tag") {
        if (keyA === "__untagged__") return 1;
        if (keyB === "__untagged__") return -1;
      }
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    },
  );

  return sortedEntries.map(([key, bucket]) =>
    buildGroup(key, bucket.label, bucket.items),
  );
}

function buildGroup(
  key: string,
  label: string,
  items: PortfolioProjectMetrics[],
): PortfolioGroup {
  const progressValues = items
    .map((i) => i.effectiveProgress)
    .filter((v): v is number => v !== null);
  const averageProgress =
    progressValues.length > 0
      ? Math.round(
          progressValues.reduce((sum, v) => sum + v, 0) / progressValues.length,
        )
      : null;

  let overdueTasks = 0;
  let upcomingMilestones = 0;
  let atRiskCount = 0;
  for (const item of items) {
    overdueTasks += item.progressSummary.overdueTasks;
    upcomingMilestones += item.upcomingMilestoneCount;
    if (item.isAtRisk) {
      atRiskCount += 1;
    }
  }

  return {
    key,
    label,
    items,
    averageProgress,
    overdueTasks,
    upcomingMilestones,
    atRiskCount,
  };
}

export interface StatusBreakdownItem {
  status: string;
  phase: StatusPhase;
  count: number;
  percentage: number;
}

export interface CategoryBreakdownItem {
  category: string;
  count: number;
  averageProgress: number | null;
  atRiskCount: number;
}

export interface PortfolioSummary {
  totalProjects: number;
  byPhase: Record<StatusPhase, number>;
  statusBreakdown: StatusBreakdownItem[];
  categoryBreakdown: CategoryBreakdownItem[];
  averageProgress: number | null;
  totalTasks: number;
  completedTasks: number;
  openTasks: number;
  overdueTasks: number;
  totalMilestones: number;
  achievedMilestones: number;
  upcomingMilestones: number;
  pastDueMilestones: number;
  missedMilestones: number;
  atRiskProjects: number;
}

/**
 * Computes portfolio-wide derived KPIs, status workflow breakdown, and category
 * distribution across a (possibly filtered) set of project metrics.
 */
export function buildPortfolioSummary(
  metrics: readonly PortfolioProjectMetrics[],
  workflow: readonly StatusWorkflowStep[],
): PortfolioSummary {
  const byPhase: Record<StatusPhase, number> = {
    planned: 0,
    active: 0,
    paused: 0,
    completed: 0,
    archived: 0,
  };

  const statusCounts = new Map<
    string,
    { status: string; phase: StatusPhase; count: number }
  >();
  const categoryStats = new Map<
    string,
    {
      category: string;
      count: number;
      progressSum: number;
      progressCount: number;
      atRiskCount: number;
    }
  >();

  let progressSum = 0;
  let progressCount = 0;
  let totalTasks = 0;
  let completedTasks = 0;
  let openTasks = 0;
  let overdueTasks = 0;
  let totalMilestones = 0;
  let achievedMilestones = 0;
  let upcomingMilestones = 0;
  let pastDueMilestones = 0;
  let missedMilestones = 0;
  let atRiskProjects = 0;

  for (const item of metrics) {
    byPhase[item.statusPhase] += 1;

    const statusKey = item.project.status.toLowerCase();
    const existingStatus = statusCounts.get(statusKey);
    if (existingStatus) {
      existingStatus.count += 1;
    } else {
      statusCounts.set(statusKey, {
        status: item.project.status,
        phase: item.statusPhase,
        count: 1,
      });
    }

    const catLabel = item.project.category || "Uncategorized";
    const catKey = catLabel.toLowerCase();
    const existingCat = categoryStats.get(catKey) ?? {
      category: catLabel,
      count: 0,
      progressSum: 0,
      progressCount: 0,
      atRiskCount: 0,
    };
    existingCat.count += 1;
    if (item.effectiveProgress !== null) {
      existingCat.progressSum += item.effectiveProgress;
      existingCat.progressCount += 1;
    }
    if (item.isAtRisk) {
      existingCat.atRiskCount += 1;
    }
    categoryStats.set(catKey, existingCat);

    if (item.effectiveProgress !== null) {
      progressSum += item.effectiveProgress;
      progressCount += 1;
    }

    totalTasks += item.progressSummary.totalTasks;
    completedTasks += item.progressSummary.completedTasks;
    openTasks += Math.max(
      0,
      item.progressSummary.activeTasks - item.progressSummary.completedTasks,
    );
    overdueTasks += item.progressSummary.overdueTasks;
    totalMilestones += item.progressSummary.totalMilestones;
    achievedMilestones += item.progressSummary.achievedMilestones;
    upcomingMilestones += item.upcomingMilestoneCount;
    pastDueMilestones += item.pastDueMilestoneCount;
    missedMilestones += item.progressSummary.missedMilestones;

    if (item.isAtRisk) {
      atRiskProjects += 1;
    }
  }

  const totalProjects = metrics.length;

  // Preserve workflow order first, then any ad-hoc statuses found on projects
  const statusBreakdown: StatusBreakdownItem[] = [];
  const seenStatuses = new Set<string>();
  for (const step of workflow) {
    const key = step.status.toLowerCase();
    seenStatuses.add(key);
    const count = statusCounts.get(key)?.count ?? 0;
    statusBreakdown.push({
      status: step.status,
      phase: step.phase,
      count,
      percentage:
        totalProjects > 0 ? Math.round((count / totalProjects) * 100) : 0,
    });
  }
  for (const [key, entry] of statusCounts.entries()) {
    if (!seenStatuses.has(key)) {
      statusBreakdown.push({
        status: entry.status,
        phase: entry.phase,
        count: entry.count,
        percentage:
          totalProjects > 0
            ? Math.round((entry.count / totalProjects) * 100)
            : 0,
      });
    }
  }

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(
    categoryStats.values(),
  )
    .map((entry) => ({
      category: entry.category,
      count: entry.count,
      averageProgress:
        entry.progressCount > 0
          ? Math.round(entry.progressSum / entry.progressCount)
          : null,
      atRiskCount: entry.atRiskCount,
    }))
    .sort((a, b) => {
      if (a.category === "Uncategorized") return 1;
      if (b.category === "Uncategorized") return -1;
      return b.count - a.count || a.category.localeCompare(b.category);
    });

  return {
    totalProjects,
    byPhase,
    statusBreakdown,
    categoryBreakdown,
    averageProgress:
      progressCount > 0 ? Math.round(progressSum / progressCount) : null,
    totalTasks,
    completedTasks,
    openTasks,
    overdueTasks,
    totalMilestones,
    achievedMilestones,
    upcomingMilestones,
    pastDueMilestones,
    missedMilestones,
    atRiskProjects,
  };
}

export interface UpcomingMilestoneItem {
  milestone: MilestoneRecord;
  projectId: string;
  projectName: string;
  projectCategory: string;
  plannedDate: string;
  daysUntil: number;
  isPastDue: boolean;
}

/**
 * Aggregates upcoming (and optionally past-due unachieved) milestones across
 * the given portfolio projects, sorted chronologically.
 */
export function collectUpcomingMilestones(
  metrics: readonly PortfolioProjectMetrics[],
  milestonesByProject: ReadonlyMap<string, readonly MilestoneRecord[]>,
  todayIso: string = formatLocalDateToIso(new Date()),
  windowDays = 30,
  includePastDue = true,
): UpcomingMilestoneItem[] {
  const horizonIso = addIsoDays(todayIso, Math.max(1, windowDays));
  const result: UpcomingMilestoneItem[] = [];

  for (const item of metrics) {
    const milestones = milestonesByProject.get(item.project.id) ?? [];
    for (const ms of milestones) {
      if (ms.status === "achieved") {
        continue;
      }
      if (!ms.plannedDate || !isValidIsoDate(ms.plannedDate)) {
        continue;
      }
      const daysUntil = diffIsoDays(todayIso, ms.plannedDate);
      const isPastDue = daysUntil < 0;
      if (isPastDue && !includePastDue) {
        continue;
      }
      if (!isPastDue && compareIsoDates(ms.plannedDate, horizonIso) > 0) {
        continue;
      }

      result.push({
        milestone: ms,
        projectId: item.project.id,
        projectName: item.project.name,
        projectCategory: item.project.category,
        plannedDate: ms.plannedDate,
        daysUntil,
        isPastDue,
      });
    }
  }

  return result.sort((a, b) => {
    const cmp = compareIsoDates(a.plannedDate, b.plannedDate);
    if (cmp !== 0) return cmp;
    return a.projectName.localeCompare(b.projectName, undefined, {
      sensitivity: "base",
    });
  });
}

export interface OverdueTaskItem {
  task: TaskRecord;
  projectId: string;
  projectName: string;
  projectCategory: string;
  dueDate: string;
  daysOverdue: number;
}

/**
 * Aggregates overdue tasks across the given portfolio projects, sorted by most
 * overdue first, then priority.
 */
export function collectOverdueTasks(
  metrics: readonly PortfolioProjectMetrics[],
  tasksByProject: ReadonlyMap<string, readonly TaskRecord[]>,
  todayIso: string = formatLocalDateToIso(new Date()),
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
): OverdueTaskItem[] {
  const result: OverdueTaskItem[] = [];

  for (const item of metrics) {
    const tasks = tasksByProject.get(item.project.id) ?? [];
    for (const task of tasks) {
      if (!isTaskOverdue(task, todayIso) || !task.dueDate) {
        continue;
      }
      result.push({
        task,
        projectId: item.project.id,
        projectName: item.project.name,
        projectCategory: item.project.category,
        dueDate: task.dueDate,
        daysOverdue: diffIsoDays(task.dueDate, todayIso),
      });
    }
  }

  return result.sort((a, b) => {
    if (b.daysOverdue !== a.daysOverdue) {
      return b.daysOverdue - a.daysOverdue;
    }
    const pA = priorityOrder.indexOf(a.task.priority);
    const pB = priorityOrder.indexOf(b.task.priority);
    if (pA !== -1 && pB !== -1 && pA !== pB) {
      return pB - pA;
    }
    return a.task.title.localeCompare(b.task.title, undefined, {
      sensitivity: "base",
    });
  });
}

export interface PortfolioSearchResults {
  query: string;
  projects: ProjectRecord[];
  tasks: Array<{ task: TaskRecord; projectName: string }>;
  milestones: Array<{ milestone: MilestoneRecord; projectName: string }>;
  decisions: Array<{ decision: DecisionRecord; projectName: string }>;
}

/**
 * Portfolio-level search across projects, tasks, milestones, and decisions.
 */
export function searchPortfolio(
  query: string,
  projects: readonly ProjectRecord[],
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  decisions: readonly DecisionRecord[],
): PortfolioSearchResults {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  if (!lower) {
    return {
      query: "",
      projects: [],
      tasks: [],
      milestones: [],
      decisions: [],
    };
  }

  const projectNames = new Map(projects.map((p) => [p.id, p.name]));

  const matchedProjects = projects.filter((p) =>
    [
      p.name,
      p.description,
      p.category,
      p.status,
      p.priority,
      p.owner,
      p.id,
      ...p.tags,
    ]
      .join(" ")
      .toLowerCase()
      .includes(lower),
  );

  const matchedTasks = tasks
    .filter((t) =>
      [t.title, t.description, t.owner, t.priority, t.status, t.id]
        .join(" ")
        .toLowerCase()
        .includes(lower),
    )
    .map((task) => ({
      task,
      projectName: projectNames.get(task.projectId) ?? task.projectId,
    }));

  const matchedMilestones = milestones
    .filter((m) =>
      [m.title, m.status, m.id, ...m.deliverables]
        .join(" ")
        .toLowerCase()
        .includes(lower),
    )
    .map((milestone) => ({
      milestone,
      projectName: projectNames.get(milestone.projectId) ?? milestone.projectId,
    }));

  const matchedDecisions = decisions
    .filter((d) =>
      [d.title, d.context, d.id].join(" ").toLowerCase().includes(lower),
    )
    .map((decision) => ({
      decision,
      projectName: projectNames.get(decision.projectId) ?? decision.projectId,
    }));

  return {
    query: trimmed,
    projects: matchedProjects,
    tasks: matchedTasks,
    milestones: matchedMilestones,
    decisions: matchedDecisions,
  };
}

// ============================================================================
// Portfolio Timeline / Portfolio Gantt Layout Engine
// ============================================================================

export interface PortfolioTimelineTick {
  label: string;
  subLabel?: string;
  startDate: string;
  x: number;
  width: number;
}

export interface PortfolioTimelineMilestonePin {
  milestone: MilestoneRecord;
  date: string;
  x: number;
  isPastDue: boolean;
}

export interface PortfolioTimelineGroupRow {
  kind: "group";
  key: string;
  label: string;
  count: number;
  y: number;
  height: number;
}

export interface PortfolioTimelineProjectRow {
  kind: "project";
  metrics: PortfolioProjectMetrics;
  startDate: string;
  endDate: string;
  durationDays: number;
  x: number;
  width: number;
  y: number;
  height: number;
  milestonePins: PortfolioTimelineMilestonePin[];
}

export type PortfolioTimelineRow =
  PortfolioTimelineGroupRow | PortfolioTimelineProjectRow;

export interface PortfolioTimelineLayout {
  scale: PortfolioScale;
  zoom: number;
  pxPerDay: number;
  timelineStart: string;
  timelineEnd: string;
  totalDays: number;
  totalWidth: number;
  totalHeight: number;
  todayIso: string;
  todayX: number | null;
  ticks: PortfolioTimelineTick[];
  rows: PortfolioTimelineRow[];
  unscheduledProjects: PortfolioProjectMetrics[];
}

export interface PortfolioTimelineOptions {
  scale: PortfolioScale;
  zoom: number;
  groupBy: PortfolioGroupBy;
  todayIso?: string;
  statusOrder?: readonly string[];
  priorityOrder?: readonly string[];
}

export function clampPortfolioZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(
    PORTFOLIO_MIN_ZOOM,
    Math.min(PORTFOLIO_MAX_ZOOM, Math.round(zoom * 100) / 100),
  );
}

/**
 * Computes a deterministic Portfolio Gantt / Timeline layout displaying
 * multi-project spans, progress fills, overlaid milestone diamonds, and Today
 * marker across Week, Month, or Quarter scales.
 */
export function buildPortfolioTimelineLayout(
  metrics: readonly PortfolioProjectMetrics[],
  milestonesByProject: ReadonlyMap<string, readonly MilestoneRecord[]>,
  options: PortfolioTimelineOptions,
): PortfolioTimelineLayout {
  const scale = options.scale;
  const zoom = clampPortfolioZoom(options.zoom);
  const pxPerDay = BASE_PX_PER_DAY[scale] * zoom;
  const todayIso = options.todayIso ?? formatLocalDateToIso(new Date());

  const scheduled: PortfolioProjectMetrics[] = [];
  const unscheduledProjects: PortfolioProjectMetrics[] = [];
  const allDates: string[] = [todayIso];

  for (const item of metrics) {
    if (item.startDate && item.endDate) {
      scheduled.push(item);
      allDates.push(item.startDate, item.endDate);
      const msList = milestonesByProject.get(item.project.id) ?? [];
      for (const ms of msList) {
        const d = ms.plannedDate ?? ms.actualDate;
        if (d && isValidIsoDate(d)) {
          allDates.push(d);
        }
      }
    } else {
      unscheduledProjects.push(item);
    }
  }

  allDates.sort(compareIsoDates);
  const minDate = allDates[0] ?? todayIso;
  const maxDate = allDates[allDates.length - 1] ?? todayIso;

  const pad = SCALE_PADDING_DAYS[scale];
  const timelineStart = alignTimelineStart(addIsoDays(minDate, -pad), scale);
  const rawTimelineEnd = addIsoDays(maxDate, pad);
  // Clamp extreme date outliers (e.g. typo year 2099) to 5 years to prevent UI freeze
  const MAX_PORTFOLIO_TIMELINE_DAYS = 1825;
  const rawTotalDays = Math.max(
    30,
    diffIsoDays(timelineStart, rawTimelineEnd) + 1,
  );
  const totalDays = Math.min(MAX_PORTFOLIO_TIMELINE_DAYS, rawTotalDays);
  const timelineEnd = addIsoDays(timelineStart, totalDays - 1);
  const totalWidth = Math.max(600, Math.round(totalDays * pxPerDay));

  const ticks = buildPortfolioTicks(timelineStart, totalDays, scale, pxPerDay);

  const todayOffset = diffIsoDays(timelineStart, todayIso);
  const todayX =
    todayOffset >= 0 && todayOffset < totalDays
      ? Math.round(todayOffset * pxPerDay + pxPerDay / 2)
      : null;

  // Group scheduled projects (for timeline we avoid duplicating a project across
  // multiple tag rows by treating "tag" as "none" unless explicitly grouped by single-valued field)
  const effectiveGroupBy: PortfolioGroupBy =
    options.groupBy === "tag" ? "none" : options.groupBy;
  const groups = groupPortfolioMetrics(
    scheduled,
    effectiveGroupBy,
    options.statusOrder,
    options.priorityOrder,
  );

  const rows: PortfolioTimelineRow[] = [];
  let currentY = 0;

  for (const group of groups) {
    if (effectiveGroupBy !== "none" && group.items.length > 0) {
      rows.push({
        kind: "group",
        key: group.key,
        label: group.label,
        count: group.items.length,
        y: currentY,
        height: PORTFOLIO_GROUP_ROW_HEIGHT,
      });
      currentY += PORTFOLIO_GROUP_ROW_HEIGHT;
    }

    for (const item of group.items) {
      const startDate = item.startDate!;
      const endDate = item.endDate!;
      const startOffset = diffIsoDays(timelineStart, startDate);
      const durationDays = Math.max(1, diffIsoDays(startDate, endDate) + 1);
      const x = Math.round(startOffset * pxPerDay);
      const width = Math.max(14, Math.round(durationDays * pxPerDay));

      const milestonePins: PortfolioTimelineMilestonePin[] = [];
      const msList = milestonesByProject.get(item.project.id) ?? [];
      for (const ms of msList) {
        const date = ms.plannedDate ?? ms.actualDate;
        if (!date || !isValidIsoDate(date)) continue;
        const msOffset = diffIsoDays(timelineStart, date);
        const pinX = Math.round(msOffset * pxPerDay + pxPerDay / 2);
        const isPastDue =
          ms.status !== "achieved" && compareIsoDates(date, todayIso) < 0;
        milestonePins.push({
          milestone: ms,
          date,
          x: pinX,
          isPastDue,
        });
      }

      rows.push({
        kind: "project",
        metrics: item,
        startDate,
        endDate,
        durationDays,
        x,
        width,
        y: currentY,
        height: PORTFOLIO_ROW_HEIGHT,
        milestonePins,
      });
      currentY += PORTFOLIO_ROW_HEIGHT;
    }
  }

  return {
    scale,
    zoom,
    pxPerDay,
    timelineStart,
    timelineEnd,
    totalDays,
    totalWidth,
    totalHeight: Math.max(currentY, PORTFOLIO_ROW_HEIGHT * 2),
    todayIso,
    todayX,
    ticks,
    rows,
    unscheduledProjects,
  };
}

function alignTimelineStart(iso: string, scale: PortfolioScale): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;

  if (scale === "week") {
    const dow = getIsoDayOfWeek(iso);
    const daysSinceMonday = dow === 0 ? 6 : dow - 1;
    return addIsoDays(iso, -daysSinceMonday);
  }
  if (scale === "month") {
    return `${parts.year}-${String(parts.month).padStart(2, "0")}-01`;
  }
  // quarter
  const quarterStartMonth = Math.floor((parts.month - 1) / 3) * 3 + 1;
  return `${parts.year}-${String(quarterStartMonth).padStart(2, "0")}-01`;
}

function buildPortfolioTicks(
  timelineStart: string,
  totalDays: number,
  scale: PortfolioScale,
  pxPerDay: number,
): PortfolioTimelineTick[] {
  const ticks: PortfolioTimelineTick[] = [];

  if (scale === "week") {
    let offset = 0;
    while (offset < totalDays) {
      const startIso = addIsoDays(timelineStart, offset);
      const parsed = parseIsoDate(startIso)!;
      const span = Math.min(7, totalDays - offset);
      const weekNum = getIsoWeekNumber(startIso);
      ticks.push({
        label: `W${String(weekNum).padStart(2, "0")}`,
        subLabel: `${SHORT_MONTHS[parsed.month - 1]!} ${parsed.day}`,
        startDate: startIso,
        x: Math.round(offset * pxPerDay),
        width: Math.max(24, Math.round(span * pxPerDay)),
      });
      offset += 7;
    }
    return ticks;
  }

  if (scale === "month") {
    let cursor = timelineStart;
    let offset = 0;
    while (offset < totalDays) {
      const parsed = parseIsoDate(cursor)!;
      const year = parsed.year;
      const monthIdx = parsed.month - 1;
      const nextMonth = new Date(Date.UTC(year, parsed.month, 1));
      const nextIso = formatUtcDate(nextMonth);
      const daysInSlice = Math.min(
        diffIsoDays(cursor, nextIso),
        totalDays - offset,
      );
      ticks.push({
        label: `${SHORT_MONTHS[monthIdx]!} ${year}`,
        startDate: cursor,
        x: Math.round(offset * pxPerDay),
        width: Math.max(36, Math.round(daysInSlice * pxPerDay)),
      });
      offset += daysInSlice;
      cursor = nextIso;
    }
    return ticks;
  }

  // Quarter scale
  let cursor = timelineStart;
  let offset = 0;
  while (offset < totalDays) {
    const parsed = parseIsoDate(cursor)!;
    const year = parsed.year;
    const quarter = Math.floor((parsed.month - 1) / 3) + 1;
    const nextQuarter = new Date(Date.UTC(year, quarter * 3, 1));
    const nextIso = formatUtcDate(nextQuarter);
    const daysInSlice = Math.min(
      diffIsoDays(cursor, nextIso),
      totalDays - offset,
    );
    ticks.push({
      label: `Q${quarter} ${year}`,
      startDate: cursor,
      x: Math.round(offset * pxPerDay),
      width: Math.max(54, Math.round(daysInSlice * pxPerDay)),
    });
    offset += daysInSlice;
    cursor = nextIso;
  }
  return ticks;
}

function formatUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function compareNullableDates(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareIsoDates(a, b);
}

function mergeUnique(
  primary: readonly string[],
  secondary: readonly string[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of [primary, secondary]) {
    for (const raw of list) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    }
  }
  return result;
}
