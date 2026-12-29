import type {
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../models/types";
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

export type GanttScale = "day" | "week" | "month";
export type GanttGroupBy = "none" | "status" | "priority" | "owner";
export type GanttResizeEdge = "start" | "end";

export const GANTT_ROW_HEIGHT = 38;
export const GANTT_GROUP_ROW_HEIGHT = 30;
export const GANTT_MIN_ZOOM = 0.5;
export const GANTT_MAX_ZOOM = 2.5;

const BASE_PX_PER_DAY: Record<GanttScale, number> = {
  day: 36,
  week: 16,
  month: 6,
};

const SCALE_PADDING_DAYS: Record<GanttScale, number> = {
  day: 5,
  week: 14,
  month: 28,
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

export interface GanttTimelineTick {
  label: string;
  subLabel?: string;
  startDate: string;
  x: number;
  width: number;
  isWeekend?: boolean;
}

export interface GanttProjectSpan {
  startDate: string;
  endDate: string;
  x: number;
  width: number;
}

export interface GanttGroupRow {
  kind: "group";
  key: string;
  label: string;
  count: number;
  y: number;
  height: number;
}

export interface GanttTaskRow {
  kind: "task";
  task: TaskRecord;
  startDate: string;
  endDate: string;
  durationDays: number;
  x: number;
  width: number;
  y: number;
  height: number;
  isCritical: boolean;
  hasScheduleConflict: boolean;
  baselineStartDate: string | null;
  baselineEndDate: string | null;
  baselineX: number | null;
  baselineWidth: number | null;
  baselineVarianceDays: number | null;
}

export interface GanttMilestoneRow {
  kind: "milestone";
  milestone: MilestoneRecord;
  date: string;
  x: number;
  y: number;
  height: number;
}

export type GanttRow = GanttGroupRow | GanttTaskRow | GanttMilestoneRow;

export interface GanttDependencyEdge {
  fromTaskId: string;
  toTaskId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  svgPath: string;
  isConflict: boolean;
  isCritical: boolean;
}

export interface CriticalPathResult {
  criticalTaskIds: Set<string>;
  projectDurationDays: number;
  hasCycle: boolean;
}

export interface GanttLayoutOptions {
  scale: GanttScale;
  zoom?: number;
  groupBy?: GanttGroupBy;
  todayIso?: string;
}

export interface GanttLayout {
  scale: GanttScale;
  zoom: number;
  pxPerDay: number;
  rangeStart: string;
  rangeEnd: string;
  totalDays: number;
  timelineWidth: number;
  totalHeight: number;
  todayIso: string;
  todayX: number | null;
  ticks: GanttTimelineTick[];
  projectSpan: GanttProjectSpan | null;
  rows: GanttRow[];
  unscheduledTasks: TaskRecord[];
  unscheduledMilestones: MilestoneRecord[];
  dependencies: GanttDependencyEdge[];
  criticalPath: CriticalPathResult;
}

/**
 * Clamps zoom multiplier within supported bounds.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return (
    Math.round(Math.max(GANTT_MIN_ZOOM, Math.min(GANTT_MAX_ZOOM, zoom)) * 100) /
    100
  );
}

/**
 * Computes effective pixels per day for a given scale and zoom level.
 */
export function getPixelsPerDay(scale: GanttScale, zoom = 1): number {
  return Math.max(2, BASE_PX_PER_DAY[scale] * clampZoom(zoom));
}

/**
 * Resolves a task's effective inclusive `[startDate, endDate]` on the Gantt
 * timeline. Returns `null` if the task has neither a valid start nor due date.
 */
export function resolveTaskDateSpan(
  task: Pick<TaskRecord, "startDate" | "dueDate">,
): { startDate: string; endDate: string; durationDays: number } | null {
  const start = isValidIsoDate(task.startDate) ? task.startDate : null;
  const due = isValidIsoDate(task.dueDate) ? task.dueDate : null;

  if (start && due) {
    const endDate = compareIsoDates(due, start) >= 0 ? due : start;
    return {
      startDate: start,
      endDate,
      durationDays: diffIsoDays(start, endDate) + 1,
    };
  }
  if (start) {
    return { startDate: start, endDate: start, durationDays: 1 };
  }
  if (due) {
    return { startDate: due, endDate: due, durationDays: 1 };
  }
  return null;
}

/**
 * Resolves a milestone's effective display date (`plannedDate`, falling back to
 * `actualDate`). Returns `null` if unscheduled.
 */
export function resolveMilestoneDate(
  milestone: Pick<MilestoneRecord, "plannedDate" | "actualDate">,
): string | null {
  if (isValidIsoDate(milestone.plannedDate)) {
    return milestone.plannedDate;
  }
  if (isValidIsoDate(milestone.actualDate)) {
    return milestone.actualDate;
  }
  return null;
}

/**
 * Shifts a task's start and due dates by `deltaDays`, preserving exact duration.
 */
export function computeDraggedDates(
  startDate: string,
  endDate: string,
  deltaDays: number,
): { startDate: string; dueDate: string } {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    throw new Error("Cannot drag task with invalid dates.");
  }
  const safeDelta = Math.trunc(deltaDays);
  return {
    startDate: addIsoDays(startDate, safeDelta),
    dueDate: addIsoDays(endDate, safeDelta),
  };
}

/**
 * Resizes either the start or end edge of a task bar by `deltaDays`, clamping
 * cleanly so `startDate <= dueDate` (minimum 1 day duration) always holds.
 */
export function computeResizedDates(
  startDate: string,
  endDate: string,
  edge: GanttResizeEdge,
  deltaDays: number,
): { startDate: string; dueDate: string } {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    throw new Error("Cannot resize task with invalid dates.");
  }
  const safeDelta = Math.trunc(deltaDays);

  if (edge === "start") {
    const candidate = addIsoDays(startDate, safeDelta);
    const clampedStart =
      compareIsoDates(candidate, endDate) <= 0 ? candidate : endDate;
    return { startDate: clampedStart, dueDate: endDate };
  }

  const candidate = addIsoDays(endDate, safeDelta);
  const clampedEnd =
    compareIsoDates(candidate, startDate) >= 0 ? candidate : startDate;
  return { startDate, dueDate: clampedEnd };
}

/**
 * Computes the Critical Path (zero-slack tasks) across scheduled tasks using
 * standard CPM forward/backward pass over the task dependency DAG.
 * Safely detects cycles and returns `{ criticalTaskIds: empty, hasCycle: true }`.
 */
export function computeCriticalPath(
  tasks: readonly TaskRecord[],
): CriticalPathResult {
  const scheduled = new Map<
    string,
    { id: string; duration: number; deps: string[] }
  >();

  for (const task of tasks) {
    if (task.status === "cancelled") continue;
    const span = resolveTaskDateSpan(task);
    if (!span) continue;
    scheduled.set(task.id, {
      id: task.id,
      duration: Math.max(1, span.durationDays),
      deps: [],
    });
  }

  if (scheduled.size === 0) {
    return {
      criticalTaskIds: new Set(),
      projectDurationDays: 0,
      hasCycle: false,
    };
  }

  const dependents = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const id of scheduled.keys()) {
    dependents.set(id, []);
    inDegree.set(id, 0);
  }

  for (const task of tasks) {
    const node = scheduled.get(task.id);
    if (!node) continue;
    const validDeps = task.dependencies.filter(
      (depId) => depId !== task.id && scheduled.has(depId),
    );
    node.deps = validDeps;
    inDegree.set(task.id, validDeps.length);
    for (const depId of validDeps) {
      dependents.get(depId)!.push(task.id);
    }
  }

  // Kahn's topological sort
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    topoOrder.push(current);
    for (const next of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }

  if (topoOrder.length !== scheduled.size) {
    return {
      criticalTaskIds: new Set(),
      projectDurationDays: 0,
      hasCycle: true,
    };
  }

  // Forward pass (earliest start / finish)
  const earliestStart = new Map<string, number>();
  const earliestFinish = new Map<string, number>();
  let projectDurationDays = 0;

  for (const id of topoOrder) {
    const node = scheduled.get(id)!;
    let es = 0;
    for (const depId of node.deps) {
      es = Math.max(es, earliestFinish.get(depId) ?? 0);
    }
    const ef = es + node.duration;
    earliestStart.set(id, es);
    earliestFinish.set(id, ef);
    projectDurationDays = Math.max(projectDurationDays, ef);
  }

  // Backward pass (latest start / finish)
  const latestStart = new Map<string, number>();
  const latestFinish = new Map<string, number>();

  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i]!;
    const node = scheduled.get(id)!;
    const nextIds = dependents.get(id) ?? [];
    let lf = projectDurationDays;
    for (const nextId of nextIds) {
      lf = Math.min(lf, latestStart.get(nextId) ?? projectDurationDays);
    }
    const ls = lf - node.duration;
    latestFinish.set(id, lf);
    latestStart.set(id, ls);
  }

  const criticalTaskIds = new Set<string>();
  for (const id of topoOrder) {
    const slack = (latestStart.get(id) ?? 0) - (earliestStart.get(id) ?? 0);
    if (slack === 0) {
      criticalTaskIds.add(id);
    }
  }

  return { criticalTaskIds, projectDurationDays, hasCycle: false };
}

/**
 * Generates timeline header ticks aligned to days, ISO weeks, or calendar months.
 */
export function buildTimelineTicks(
  rangeStart: string,
  totalDays: number,
  scale: GanttScale,
  pxPerDay: number,
): GanttTimelineTick[] {
  const safeTotalDays = Math.min(1825, Math.max(1, totalDays));
  const ticks: GanttTimelineTick[] = [];

  if (scale === "day") {
    for (let i = 0; i < safeTotalDays; i++) {
      const date = addIsoDays(rangeStart, i);
      const parts = parseIsoDate(date)!;
      const dow = getIsoDayOfWeek(date);
      ticks.push({
        label: String(parts.day),
        subLabel:
          parts.day === 1 || i === 0
            ? `${SHORT_MONTHS[parts.month - 1]} ${parts.year}`
            : undefined,
        startDate: date,
        x: i * pxPerDay,
        width: pxPerDay,
        isWeekend: dow === 0 || dow === 6,
      });
    }
    return ticks;
  }

  if (scale === "week") {
    let dayIdx = 0;
    while (dayIdx < totalDays) {
      const date = addIsoDays(rangeStart, dayIdx);
      const dow = getIsoDayOfWeek(date);
      // Align chunk to end on Sunday (dow === 0)
      const daysUntilSunday = dow === 0 ? 1 : 8 - dow;
      const spanDays = Math.min(daysUntilSunday, totalDays - dayIdx);
      const parts = parseIsoDate(date)!;
      const weekNum = getIsoWeekNumber(date);

      ticks.push({
        label: `W${weekNum}`,
        subLabel: `${SHORT_MONTHS[parts.month - 1]} ${parts.day}`,
        startDate: date,
        x: dayIdx * pxPerDay,
        width: spanDays * pxPerDay,
      });
      dayIdx += spanDays;
    }
    return ticks;
  }

  // Monthly scale
  let dayIdx = 0;
  while (dayIdx < totalDays) {
    const date = addIsoDays(rangeStart, dayIdx);
    const parts = parseIsoDate(date)!;
    const daysInMonth = new Date(
      Date.UTC(parts.year, parts.month, 0),
    ).getUTCDate();
    const remainingInMonth = daysInMonth - parts.day + 1;
    const spanDays = Math.min(remainingInMonth, totalDays - dayIdx);

    ticks.push({
      label: `${SHORT_MONTHS[parts.month - 1]} ${parts.year}`,
      startDate: date,
      x: dayIdx * pxPerDay,
      width: spanDays * pxPerDay,
    });
    dayIdx += spanDays;
  }
  return ticks;
}

/**
 * Builds an orthogonal SVG connector path from a predecessor bar's right edge
 * to a successor bar's left edge.
 */
export function buildDependencyPath(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string {
  const lead = 12;
  if (toX >= fromX + lead * 2) {
    const midX = Math.round((fromX + toX) / 2);
    return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
  }
  const midY =
    fromY < toY ? fromY + GANTT_ROW_HEIGHT / 2 : fromY - GANTT_ROW_HEIGHT / 2;
  const exitX = fromX + lead;
  const entryX = toX - lead;
  return `M ${fromX} ${fromY} L ${exitX} ${fromY} L ${exitX} ${midY} L ${entryX} ${midY} L ${entryX} ${toY} L ${toX} ${toY}`;
}

/**
 * Computes the complete, pure Gantt chart layout for a project, its tasks,
 * and its milestones.
 */
export function computeGanttLayout(
  project: ProjectRecord,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  options: GanttLayoutOptions,
): GanttLayout {
  const scale = options.scale;
  const zoom = clampZoom(options.zoom ?? 1);
  const groupBy = options.groupBy ?? "none";
  const todayIso =
    options.todayIso && isValidIsoDate(options.todayIso)
      ? options.todayIso
      : formatLocalDateToIso(new Date());
  const pxPerDay = getPixelsPerDay(scale, zoom);

  const scheduledTasks: Array<{
    task: TaskRecord;
    startDate: string;
    endDate: string;
    durationDays: number;
  }> = [];
  const unscheduledTasks: TaskRecord[] = [];

  for (const task of tasks) {
    const span = resolveTaskDateSpan(task);
    if (span) {
      scheduledTasks.push({ task, ...span });
    } else {
      unscheduledTasks.push(task);
    }
  }

  scheduledTasks.sort((a, b) => {
    const cmp = compareIsoDates(a.startDate, b.startDate);
    if (cmp !== 0) return cmp;
    return a.task.title.localeCompare(b.task.title, undefined, {
      sensitivity: "base",
    });
  });

  const scheduledMilestones: Array<{
    milestone: MilestoneRecord;
    date: string;
  }> = [];
  const unscheduledMilestones: MilestoneRecord[] = [];

  for (const milestone of milestones) {
    const date = resolveMilestoneDate(milestone);
    if (date) {
      scheduledMilestones.push({ milestone, date });
    } else {
      unscheduledMilestones.push(milestone);
    }
  }
  scheduledMilestones.sort((a, b) => compareIsoDates(a.date, b.date));

  // Determine overall timeline bounds
  const allDates: string[] = [todayIso];
  if (isValidIsoDate(project.startDate)) allDates.push(project.startDate);
  if (isValidIsoDate(project.endDate)) allDates.push(project.endDate);
  for (const item of scheduledTasks) {
    allDates.push(item.startDate, item.endDate);
    if (
      item.task.baselineStartDate &&
      isValidIsoDate(item.task.baselineStartDate)
    ) {
      allDates.push(item.task.baselineStartDate);
    }
    if (
      item.task.baselineDueDate &&
      isValidIsoDate(item.task.baselineDueDate)
    ) {
      allDates.push(item.task.baselineDueDate);
    }
  }
  for (const item of scheduledMilestones) {
    allDates.push(item.date);
  }

  allDates.sort(compareIsoDates);
  const minDate = allDates[0] ?? todayIso;
  const maxDate = allDates[allDates.length - 1] ?? todayIso;
  const padding = SCALE_PADDING_DAYS[scale];

  const rangeStart = addIsoDays(minDate, -padding);
  let rangeEnd = addIsoDays(maxDate, padding);

  // Ensure a clean minimum timeline span for visual clarity
  const minSpanDays = scale === "day" ? 21 : scale === "week" ? 56 : 120;
  if (diffIsoDays(rangeStart, rangeEnd) + 1 < minSpanDays) {
    rangeEnd = addIsoDays(rangeStart, minSpanDays - 1);
  }

  const totalDays = diffIsoDays(rangeStart, rangeEnd) + 1;
  const timelineWidth = Math.round(totalDays * pxPerDay);
  const ticks = buildTimelineTicks(rangeStart, totalDays, scale, pxPerDay);

  const todayOffset = diffIsoDays(rangeStart, todayIso);
  const todayX =
    todayOffset >= 0 && todayOffset < totalDays
      ? Math.round((todayOffset + 0.5) * pxPerDay)
      : null;

  let projectSpan: GanttProjectSpan | null = null;
  if (
    isValidIsoDate(project.startDate) &&
    isValidIsoDate(project.endDate) &&
    compareIsoDates(project.startDate, project.endDate) <= 0
  ) {
    const startOffset = diffIsoDays(rangeStart, project.startDate);
    const spanDays = diffIsoDays(project.startDate, project.endDate) + 1;
    projectSpan = {
      startDate: project.startDate,
      endDate: project.endDate,
      x: Math.round(startOffset * pxPerDay),
      width: Math.max(8, Math.round(spanDays * pxPerDay)),
    };
  }

  const criticalPath = computeCriticalPath(tasks);
  const rows: GanttRow[] = [];
  const taskRowById = new Map<string, GanttTaskRow>();
  let currentY = 0;

  const makeTaskRow = (
    item: (typeof scheduledTasks)[number],
    y: number,
  ): GanttTaskRow => {
    const startOffset = diffIsoDays(rangeStart, item.startDate);
    const bStart =
      item.task.baselineStartDate && isValidIsoDate(item.task.baselineStartDate)
        ? item.task.baselineStartDate
        : null;
    const bDue =
      item.task.baselineDueDate && isValidIsoDate(item.task.baselineDueDate)
        ? item.task.baselineDueDate
        : null;
    const baselineStartDate = bStart ?? bDue;
    const baselineEndDate = bDue ?? bStart;

    let baselineX: number | null = null;
    let baselineWidth: number | null = null;
    let baselineVarianceDays: number | null = null;

    if (baselineStartDate && baselineEndDate) {
      const normalizedStart =
        compareIsoDates(baselineStartDate, baselineEndDate) <= 0
          ? baselineStartDate
          : baselineEndDate;
      const normalizedEnd =
        compareIsoDates(baselineStartDate, baselineEndDate) <= 0
          ? baselineEndDate
          : baselineStartDate;
      const bOffset = diffIsoDays(rangeStart, normalizedStart);
      const bDays = Math.max(
        1,
        diffIsoDays(normalizedStart, normalizedEnd) + 1,
      );
      baselineX = Math.round(bOffset * pxPerDay);
      baselineWidth = Math.max(10, Math.round(bDays * pxPerDay));
      baselineVarianceDays = diffIsoDays(normalizedEnd, item.endDate);
    }

    return {
      kind: "task",
      task: item.task,
      startDate: item.startDate,
      endDate: item.endDate,
      durationDays: item.durationDays,
      x: Math.round(startOffset * pxPerDay),
      width: Math.max(12, Math.round(item.durationDays * pxPerDay)),
      y,
      height: GANTT_ROW_HEIGHT,
      isCritical: criticalPath.criticalTaskIds.has(item.task.id),
      hasScheduleConflict: false,
      baselineStartDate,
      baselineEndDate,
      baselineX,
      baselineWidth,
      baselineVarianceDays,
    };
  };

  if (groupBy === "none") {
    for (const item of scheduledTasks) {
      const row = makeTaskRow(item, currentY);
      rows.push(row);
      taskRowById.set(item.task.id, row);
      currentY += GANTT_ROW_HEIGHT;
    }
  } else {
    const groups = new Map<string, typeof scheduledTasks>();
    for (const item of scheduledTasks) {
      const key =
        groupBy === "status"
          ? item.task.status
          : groupBy === "priority"
            ? item.task.priority || "unspecified"
            : item.task.owner || "Unassigned";
      let bucket = groups.get(key);
      if (!bucket) {
        bucket = [];
        groups.set(key, bucket);
      }
      bucket.push(item);
    }

    for (const [label, items] of groups.entries()) {
      rows.push({
        kind: "group",
        key: `group:${label}`,
        label,
        count: items.length,
        y: currentY,
        height: GANTT_GROUP_ROW_HEIGHT,
      });
      currentY += GANTT_GROUP_ROW_HEIGHT;

      for (const item of items) {
        const row = makeTaskRow(item, currentY);
        rows.push(row);
        taskRowById.set(item.task.id, row);
        currentY += GANTT_ROW_HEIGHT;
      }
    }
  }

  // Append scheduled milestones section at the bottom of the Gantt chart
  if (scheduledMilestones.length > 0) {
    rows.push({
      kind: "group",
      key: "group:milestones",
      label: "Milestones",
      count: scheduledMilestones.length,
      y: currentY,
      height: GANTT_GROUP_ROW_HEIGHT,
    });
    currentY += GANTT_GROUP_ROW_HEIGHT;

    for (const item of scheduledMilestones) {
      const offset = diffIsoDays(rangeStart, item.date);
      rows.push({
        kind: "milestone",
        milestone: item.milestone,
        date: item.date,
        x: Math.round((offset + 0.5) * pxPerDay),
        y: currentY,
        height: GANTT_ROW_HEIGHT,
      });
      currentY += GANTT_ROW_HEIGHT;
    }
  }

  // Compute SVG dependency edges and flag schedule conflicts
  const dependencies: GanttDependencyEdge[] = [];
  for (const toRow of taskRowById.values()) {
    for (const depId of toRow.task.dependencies) {
      const fromRow = taskRowById.get(depId);
      if (!fromRow) continue;

      const isConflict = compareIsoDates(toRow.startDate, fromRow.endDate) < 0;
      if (isConflict) {
        toRow.hasScheduleConflict = true;
      }

      const fromX = fromRow.x + fromRow.width;
      const fromY = Math.round(fromRow.y + fromRow.height / 2);
      const toX = toRow.x;
      const toY = Math.round(toRow.y + toRow.height / 2);

      const isZeroSlackEdge =
        fromRow.isCritical &&
        toRow.isCritical &&
        diffIsoDays(fromRow.endDate, toRow.startDate) <= 1;

      dependencies.push({
        fromTaskId: fromRow.task.id,
        toTaskId: toRow.task.id,
        fromX,
        fromY,
        toX,
        toY,
        svgPath: buildDependencyPath(fromX, fromY, toX, toY),
        isConflict,
        isCritical: isZeroSlackEdge,
      });
    }
  }

  return {
    scale,
    zoom,
    pxPerDay,
    rangeStart,
    rangeEnd,
    totalDays,
    timelineWidth,
    totalHeight: Math.max(GANTT_ROW_HEIGHT * 2, currentY),
    todayIso,
    todayX,
    ticks,
    projectSpan,
    rows,
    unscheduledTasks,
    unscheduledMilestones,
    dependencies,
    criticalPath,
  };
}
