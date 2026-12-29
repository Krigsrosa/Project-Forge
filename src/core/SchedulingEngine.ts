import type { TaskRecord } from "../models/types";
import {
  addIsoDays,
  addWorkingDays,
  compareIsoDates,
  DEFAULT_WORKING_CALENDAR,
  diffIsoDays,
  diffWorkingDays,
  snapToWorkingDay,
  type WorkingCalendar,
} from "../utils/dates";
import { isValidForgeId } from "../utils/identifiers";

export type DependencyType = "FS" | "SS" | "FF";

export interface TaskDependencySpec {
  taskId: string;
  type: DependencyType;
  lagDays: number;
}

export interface CascadeShiftItem {
  taskId: string;
  title: string;
  oldStartDate: string;
  oldDueDate: string;
  newStartDate: string;
  newDueDate: string;
  deltaDays: number;
}

const DEP_SPEC_PATTERN =
  /^(pft-[a-z0-9]{4,32})(?::(FS|SS|FF))?(?:([+-]\d+)d)?$/i;

/**
 * Parses dependency tokens supporting backward-compatible plain IDs (`pft-abc`)
 * as well as FS/SS/FF types and lag/lead offsets (`pft-abc:SS+2d`, `pft-abc-1d`).
 */
export function parseDependencySpec(raw: string): TaskDependencySpec | null {
  const trimmed = raw.trim();
  const match = DEP_SPEC_PATTERN.exec(trimmed);
  if (!match || !match[1] || !isValidForgeId(match[1], "pft")) {
    return null;
  }
  const type = (match[2]?.toUpperCase() as DependencyType | undefined) ?? "FS";
  const lagDays = match[3] ? Number(match[3]) : 0;
  return {
    taskId: match[1],
    type,
    lagDays: Number.isFinite(lagDays) ? lagDays : 0,
  };
}

export function formatDependencySpec(spec: TaskDependencySpec): string {
  const typeSuffix = spec.type !== "FS" ? `:${spec.type}` : "";
  const lagSuffix =
    spec.lagDays > 0
      ? `+${spec.lagDays}d`
      : spec.lagDays < 0
        ? `${spec.lagDays}d`
        : "";
  return `${spec.taskId}${typeSuffix}${lagSuffix}`;
}

/**
 * Computes cascading schedule adjustments for all downstream dependent tasks
 * when `movedTaskId` moves to `[newStartDate, newDueDate]`.
 * Respects FS/SS/FF dependency types, lag/lead days, and working-day calendars.
 */
export function computeCascadeSchedule(
  tasks: readonly TaskRecord[],
  movedTaskId: string,
  newStartDate: string,
  newDueDate: string,
  calendar: WorkingCalendar = DEFAULT_WORKING_CALENDAR,
  useWorkingDays = true,
): CascadeShiftItem[] {
  const taskById = new Map<string, TaskRecord>();
  const datesById = new Map<string, { start: string; due: string }>();

  for (const t of tasks) {
    taskById.set(t.id, t);
    const start = t.startDate ?? t.dueDate;
    const due = t.dueDate ?? t.startDate;
    if (start && due) {
      datesById.set(t.id, { start, due });
    }
  }

  datesById.set(movedTaskId, { start: newStartDate, due: newDueDate });

  // Build adjacency list: predecessor -> list of (successorId, spec)
  const dependents = new Map<
    string,
    Array<{ successorId: string; spec: TaskDependencySpec }>
  >();
  for (const t of tasks) {
    for (const rawDep of t.dependencies) {
      const spec = parseDependencySpec(rawDep);
      if (!spec) continue;
      let list = dependents.get(spec.taskId);
      if (!list) {
        list = [];
        dependents.set(spec.taskId, list);
      }
      list.push({ successorId: t.id, spec });
    }
  }

  const shiftDate = (iso: string, delta: number): string =>
    useWorkingDays
      ? addWorkingDays(iso, delta, calendar)
      : addIsoDays(iso, delta);

  const measureDuration = (start: string, due: string): number =>
    useWorkingDays
      ? Math.max(0, diffWorkingDays(start, due, calendar))
      : Math.max(0, diffIsoDays(start, due));

  const queue: string[] = [movedTaskId];
  const shifts = new Map<string, CascadeShiftItem>();
  let iterations = 0;

  while (queue.length > 0 && iterations < tasks.length * 4) {
    iterations += 1;
    const predId = queue.shift()!;
    const predDates = datesById.get(predId);
    if (!predDates) continue;

    for (const { successorId, spec } of dependents.get(predId) ?? []) {
      const succTask = taskById.get(successorId);
      const succDates = datesById.get(successorId);
      if (!succTask || !succDates) continue;

      const duration = measureDuration(succDates.start, succDates.due);
      let requiredStart = succDates.start;

      if (spec.type === "FS") {
        // Successor starts after predecessor ends + 1 day + lag
        requiredStart = shiftDate(predDates.due, 1 + spec.lagDays);
      } else if (spec.type === "SS") {
        requiredStart = shiftDate(predDates.start, spec.lagDays);
      } else if (spec.type === "FF") {
        const requiredDue = shiftDate(predDates.due, spec.lagDays);
        requiredStart = shiftDate(requiredDue, -duration);
      }

      if (useWorkingDays) {
        requiredStart = snapToWorkingDay(requiredStart, calendar, 1);
      }

      if (compareIsoDates(requiredStart, succDates.start) > 0) {
        const nextDue = shiftDate(requiredStart, duration);
        datesById.set(successorId, { start: requiredStart, due: nextDue });

        const origStart = succTask.startDate ?? succTask.dueDate ?? succDates.start;
        const origDue = succTask.dueDate ?? succTask.startDate ?? succDates.due;
        shifts.set(successorId, {
          taskId: successorId,
          title: succTask.title,
          oldStartDate: origStart,
          oldDueDate: origDue,
          newStartDate: requiredStart,
          newDueDate: nextDue,
          deltaDays: diffIsoDays(origStart, requiredStart),
        });
        queue.push(successorId);
      }
    }
  }

  return [...shifts.values()];
}
