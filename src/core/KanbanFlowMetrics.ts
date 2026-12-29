import type { TaskRecord } from "../models/types";
import { diffIsoDays, isValidIsoDate } from "../utils/dates";

/**
 * Kanban flow analytics (Feature C.12):
 * Lead Time, Cycle Time, and Aging Cards detection.
 */

export interface AgingCardAlert {
  task: TaskRecord;
  daysInProgress: number;
}

export interface KanbanFlowMetrics {
  completedCount: number;
  avgLeadTimeDays: number | null;
  avgCycleTimeDays: number | null;
  agingCards: AgingCardAlert[];
}

export function computeKanbanFlowMetrics(
  tasks: readonly TaskRecord[],
  todayIso: string,
  agingThresholdDays = 7,
): KanbanFlowMetrics {
  const leadTimes: number[] = [];
  const cycleTimes: number[] = [];
  const agingCards: AgingCardAlert[] = [];

  for (const task of tasks) {
    if (task.status === "done" && task.completedDate && isValidIsoDate(task.completedDate)) {
      if (task.startDate && isValidIsoDate(task.startDate)) {
        leadTimes.push(Math.max(0, diffIsoDays(task.startDate, task.completedDate)));
      }
      const cycleAnchor = task.startedDate ?? task.startDate;
      if (cycleAnchor && isValidIsoDate(cycleAnchor)) {
        cycleTimes.push(Math.max(0, diffIsoDays(cycleAnchor, task.completedDate)));
      }
    } else if (task.status === "in-progress") {
      const anchor = task.startedDate ?? task.startDate;
      if (anchor && isValidIsoDate(anchor)) {
        const age = diffIsoDays(anchor, todayIso);
        if (age >= agingThresholdDays) {
          agingCards.push({ task, daysInProgress: age });
        }
      }
    }
  }

  agingCards.sort((a, b) => b.daysInProgress - a.daysInProgress);

  const avg = (arr: number[]): number | null =>
    arr.length > 0
      ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10
      : null;

  return {
    completedCount: leadTimes.length || cycleTimes.length,
    avgLeadTimeDays: avg(leadTimes),
    avgCycleTimeDays: avg(cycleTimes),
    agingCards,
  };
}
