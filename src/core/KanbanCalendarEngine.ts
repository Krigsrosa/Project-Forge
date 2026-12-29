import type {
  CalendarWeekStart,
  KanbanColumnConfig,
  MilestoneRecord,
  ProjectRecord,
  TaskFilter,
  TaskRecord,
  TaskStatus,
  UpdateTaskInput,
} from "../models/types";
import {
  addIsoDays,
  compareIsoDates,
  formatLocalDateToIso,
  getIsoDayOfWeek,
  getIsoWeekNumber,
  isValidIsoDate,
  parseIsoDate,
} from "../utils/dates";
import {
  filterAndSortMilestones,
  filterAndSortTasks,
  isTaskOverdue,
} from "./TaskMilestoneParser";

const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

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

const WEEKDAYS_MONDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_SUNDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface KanbanColumnData {
  config: KanbanColumnConfig;
  tasks: TaskRecord[];
  isOverWipLimit: boolean;
}

export interface KanbanBoardData {
  columns: KanbanColumnData[];
  unmappedTasks: TaskRecord[];
  totalVisibleTasks: number;
}

/**
 * Builds a single-source-of-truth Kanban board from tasks and configured
 * columns. Reuses `filterAndSortTasks` so filtering matches Task List & Calendar
 * identically, and guarantees each task appears in at most one column.
 */
export function buildKanbanBoard(
  tasks: readonly TaskRecord[],
  columns: readonly KanbanColumnConfig[],
  filter: TaskFilter = {},
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
  todayIso: string = formatLocalDateToIso(new Date()),
): KanbanBoardData {
  const visibleTasks = filterAndSortTasks(
    tasks,
    filter,
    { field: "priority", direction: "desc" },
    priorityOrder,
    todayIso,
  );

  const buckets = new Map<TaskStatus, TaskRecord[]>();
  for (const col of columns) {
    if (!buckets.has(col.status)) {
      buckets.set(col.status, []);
    }
  }

  const unmappedTasks: TaskRecord[] = [];
  const placedTaskIds = new Set<string>();

  for (const task of visibleTasks) {
    const key = `${task.projectId}:${task.id}`;
    if (placedTaskIds.has(key)) continue;
    placedTaskIds.add(key);

    const bucket = buckets.get(task.status);
    if (bucket) {
      bucket.push(task);
    } else {
      unmappedTasks.push(task);
    }
  }

  const columnData: KanbanColumnData[] = columns.map((config) => {
    const colTasks = buckets.get(config.status) ?? [];
    return {
      config,
      tasks: colTasks,
      isOverWipLimit:
        config.wipLimit !== null && colTasks.length > config.wipLimit,
    };
  });

  return {
    columns: columnData,
    unmappedTasks,
    totalVisibleTasks: visibleTasks.length,
  };
}

/**
 * Computes the consistent `UpdateTaskInput` payload when a task card is moved
 * to a target Kanban status column.
 */
export function getKanbanTransitionUpdate(
  task: Pick<TaskRecord, "status" | "progress">,
  targetStatus: TaskStatus,
  todayIso: string = formatLocalDateToIso(new Date()),
): UpdateTaskInput {
  if (targetStatus === "done") {
    return {
      status: "done",
      progress: 100,
      completedDate: todayIso,
    };
  }

  const nextProgress =
    task.status === "done"
      ? targetStatus === "in-progress"
        ? 50
        : 0
      : task.progress;

  return {
    status: targetStatus,
    progress: nextProgress,
    completedDate: null,
  };
}

// ============================================================================
// Calendar Engine
// ============================================================================

export type CalendarViewMode = "month" | "week";
export type CalendarEventKind =
  "task-due" | "milestone" | "project-start" | "project-end";

export interface CalendarEvent {
  id: string;
  kind: CalendarEventKind;
  date: string;
  title: string;
  projectId: string;
  projectName: string;
  status: string;
  priority?: string;
  isOverdue?: boolean;
  taskId?: string;
  milestoneId?: string;
}

export interface CalendarFilter extends TaskFilter {
  showTasks?: boolean;
  showMilestones?: boolean;
  showProjectEvents?: boolean;
}

export interface CalendarDayCell {
  date: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  events: CalendarEvent[];
}

export interface CalendarGrid {
  mode: CalendarViewMode;
  anchorDate: string;
  title: string;
  rangeStart: string;
  rangeEnd: string;
  weekdayHeaders: string[];
  days: CalendarDayCell[];
  totalEvents: number;
}

/**
 * Collects task deadlines, milestones, and project start/end events from the
 * single-source-of-truth project/task/milestone records using consistent filters.
 */
export function collectCalendarEvents(
  projects: readonly ProjectRecord[],
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
  filter: CalendarFilter = {},
  priorityOrder: readonly string[] = ["low", "medium", "high", "critical"],
  todayIso: string = formatLocalDateToIso(new Date()),
): CalendarEvent[] {
  const showTasks = filter.showTasks !== false;
  const showMilestones = filter.showMilestones !== false;
  const showProjectEvents = filter.showProjectEvents !== false;

  const projectMap = new Map<string, ProjectRecord>();
  for (const project of projects) {
    projectMap.set(project.id, project);
  }

  const events: CalendarEvent[] = [];

  if (showTasks) {
    const filteredTasks = filterAndSortTasks(
      tasks,
      filter,
      { field: "dueDate", direction: "asc" },
      priorityOrder,
      todayIso,
    );
    for (const task of filteredTasks) {
      if (!task.dueDate || !isValidIsoDate(task.dueDate)) continue;
      const proj = projectMap.get(task.projectId);
      events.push({
        id: `task:${task.projectId}:${task.id}`,
        kind: "task-due",
        date: task.dueDate,
        title: task.title,
        projectId: task.projectId,
        projectName: proj?.name ?? task.projectId,
        status: task.status,
        priority: task.priority,
        isOverdue: isTaskOverdue(task, todayIso),
        taskId: task.id,
      });
    }
  }

  if (showMilestones && !filter.overdueOnly) {
    const filteredMilestones = filterAndSortMilestones(milestones, {
      projectId: filter.projectId,
      search: filter.search,
    });
    for (const ms of filteredMilestones) {
      const date = isValidIsoDate(ms.plannedDate)
        ? ms.plannedDate
        : isValidIsoDate(ms.actualDate)
          ? ms.actualDate
          : null;
      if (!date) continue;
      const proj = projectMap.get(ms.projectId);
      events.push({
        id: `milestone:${ms.projectId}:${ms.id}`,
        kind: "milestone",
        date,
        title: ms.title,
        projectId: ms.projectId,
        projectName: proj?.name ?? ms.projectId,
        status: ms.status,
        milestoneId: ms.id,
      });
    }
  }

  if (showProjectEvents && !filter.overdueOnly) {
    const search = filter.search?.trim().toLowerCase() ?? "";
    const projectFilter = filter.projectId?.trim() ?? "";

    for (const proj of projects) {
      if (
        projectFilter &&
        projectFilter !== "all" &&
        proj.id !== projectFilter
      ) {
        continue;
      }
      if (search && !proj.name.toLowerCase().includes(search)) {
        continue;
      }
      if (isValidIsoDate(proj.startDate)) {
        events.push({
          id: `proj-start:${proj.id}`,
          kind: "project-start",
          date: proj.startDate,
          title: `${proj.name} (Start)`,
          projectId: proj.id,
          projectName: proj.name,
          status: proj.status,
          priority: proj.priority,
        });
      }
      if (isValidIsoDate(proj.endDate)) {
        events.push({
          id: `proj-end:${proj.id}`,
          kind: "project-end",
          date: proj.endDate,
          title: `${proj.name} (End)`,
          projectId: proj.id,
          projectName: proj.name,
          status: proj.status,
          priority: proj.priority,
        });
      }
    }
  }

  const kindOrder: Record<CalendarEventKind, number> = {
    "project-start": 0,
    milestone: 1,
    "task-due": 2,
    "project-end": 3,
  };

  return events.sort((a, b) => {
    const dateCmp = compareIsoDates(a.date, b.date);
    if (dateCmp !== 0) return dateCmp;
    const kindCmp = kindOrder[a.kind] - kindOrder[b.kind];
    if (kindCmp !== 0) return kindCmp;
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}

function getWeekStartDate(
  isoDate: string,
  weekStart: CalendarWeekStart,
): string {
  const dow = getIsoDayOfWeek(isoDate); // 0 = Sun .. 6 = Sat
  const offset = weekStart === "monday" ? (dow === 0 ? 6 : dow - 1) : dow;
  return addIsoDays(isoDate, -offset);
}

/**
 * Navigates the Calendar anchor date backward (-1) or forward (+1) by one
 * calendar month (clamping day to valid month length) or one 7-day week.
 */
export function navigateCalendarAnchor(
  mode: CalendarViewMode,
  anchorDate: string,
  direction: -1 | 1,
): string {
  const safeAnchor = isValidIsoDate(anchorDate)
    ? anchorDate
    : formatLocalDateToIso(new Date());

  if (mode === "week") {
    return addIsoDays(safeAnchor, direction * 7);
  }

  const parts = parseIsoDate(safeAnchor)!;
  const targetMonthIndex = parts.year * 12 + (parts.month - 1) + direction;
  const nextYear = Math.floor(targetMonthIndex / 12);
  const nextMonth = (targetMonthIndex % 12) + 1;
  const maxDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const nextDay = Math.min(parts.day, maxDay);

  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-${String(nextDay).padStart(2, "0")}`;
}

/**
 * Builds a complete Monthly or Weekly calendar grid populated with events.
 */
export function buildCalendarGrid(
  mode: CalendarViewMode,
  anchorDate: string,
  events: readonly CalendarEvent[],
  weekStart: CalendarWeekStart = "monday",
  todayIso: string = formatLocalDateToIso(new Date()),
): CalendarGrid {
  const safeAnchor = isValidIsoDate(anchorDate) ? anchorDate : todayIso;
  const anchorParts = parseIsoDate(safeAnchor)!;

  let rangeStart: string;
  let totalDays: number;
  let title: string;

  if (mode === "week") {
    rangeStart = getWeekStartDate(safeAnchor, weekStart);
    totalDays = 7;
    const rangeEnd = addIsoDays(rangeStart, 6);
    const startParts = parseIsoDate(rangeStart)!;
    const endParts = parseIsoDate(rangeEnd)!;
    const weekNum = getIsoWeekNumber(safeAnchor);
    title = `Week ${weekNum} · ${SHORT_MONTHS[startParts.month - 1]} ${startParts.day} – ${SHORT_MONTHS[endParts.month - 1]} ${endParts.day}, ${endParts.year}`;
  } else {
    const firstOfMonth = `${String(anchorParts.year).padStart(4, "0")}-${String(anchorParts.month).padStart(2, "0")}-01`;
    const daysInMonth = new Date(
      Date.UTC(anchorParts.year, anchorParts.month, 0),
    ).getUTCDate();
    const lastOfMonth = `${String(anchorParts.year).padStart(4, "0")}-${String(anchorParts.month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

    rangeStart = getWeekStartDate(firstOfMonth, weekStart);
    const lastWeekStart = getWeekStartDate(lastOfMonth, weekStart);
    const gridEnd = addIsoDays(lastWeekStart, 6);
    totalDays =
      Math.round(
        (Date.UTC(
          parseIsoDate(gridEnd)!.year,
          parseIsoDate(gridEnd)!.month - 1,
          parseIsoDate(gridEnd)!.day,
        ) -
          Date.UTC(
            parseIsoDate(rangeStart)!.year,
            parseIsoDate(rangeStart)!.month - 1,
            parseIsoDate(rangeStart)!.day,
          )) /
          86_400_000,
      ) + 1;
    title = `${FULL_MONTHS[anchorParts.month - 1]} ${anchorParts.year}`;
  }

  const rangeEnd = addIsoDays(rangeStart, totalDays - 1);

  const eventsByDate = new Map<string, CalendarEvent[]>();
  let totalEvents = 0;

  for (const event of events) {
    if (
      compareIsoDates(event.date, rangeStart) >= 0 &&
      compareIsoDates(event.date, rangeEnd) <= 0
    ) {
      let list = eventsByDate.get(event.date);
      if (!list) {
        list = [];
        eventsByDate.set(event.date, list);
      }
      list.push(event);
      totalEvents += 1;
    }
  }

  const days: CalendarDayCell[] = [];
  for (let i = 0; i < totalDays; i++) {
    const date = addIsoDays(rangeStart, i);
    const parts = parseIsoDate(date)!;
    const dow = getIsoDayOfWeek(date);
    days.push({
      date,
      dayNumber: parts.day,
      isCurrentMonth:
        mode === "week" ||
        (parts.year === anchorParts.year && parts.month === anchorParts.month),
      isToday: date === todayIso,
      isWeekend: dow === 0 || dow === 6,
      events: eventsByDate.get(date) ?? [],
    });
  }

  return {
    mode,
    anchorDate: safeAnchor,
    title,
    rangeStart,
    rangeEnd,
    weekdayHeaders:
      weekStart === "monday" ? [...WEEKDAYS_MONDAY] : [...WEEKDAYS_SUNDAY],
    days,
    totalEvents,
  };
}
