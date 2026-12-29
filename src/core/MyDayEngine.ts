import type {
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../models/types";
import { addIsoDays, compareIsoDates, isValidIsoDate } from "../utils/dates";

export interface MyDayTaskItem {
  task: TaskRecord;
  project: ProjectRecord;
  isOverdue: boolean;
  isDueToday: boolean;
}

export interface MyDayMilestoneItem {
  milestone: MilestoneRecord;
  project: ProjectRecord;
  effectiveDate: string;
  isPastDue: boolean;
}

export interface MyDaySnapshot {
  todayIso: string;
  weekEndIso: string;
  overdue: MyDayTaskItem[];
  dueToday: MyDayTaskItem[];
  inProgress: MyDayTaskItem[];
  blocked: MyDayTaskItem[];
  weeklyMilestones: MyDayMilestoneItem[];
}

/**
 * Aggregates daily and weekly execution focus across all projects without
 * duplicating any data outside the vault Markdown files.
 */
export function buildMyDaySnapshot(
  projects: readonly ProjectRecord[],
  tasksByProjectId: ReadonlyMap<string, readonly TaskRecord[]>,
  milestonesByProjectId: ReadonlyMap<string, readonly MilestoneRecord[]>,
  todayIso: string,
  ownerFilter = "",
): MyDaySnapshot {
  const weekEndIso = addIsoDays(todayIso, 7);
  const ownerNorm = ownerFilter.trim().toLowerCase();

  const overdue: MyDayTaskItem[] = [];
  const dueToday: MyDayTaskItem[] = [];
  const inProgress: MyDayTaskItem[] = [];
  const blocked: MyDayTaskItem[] = [];
  const weeklyMilestones: MyDayMilestoneItem[] = [];

  for (const project of projects) {
    const tasks = tasksByProjectId.get(project.id) ?? [];
    for (const task of tasks) {
      if (task.status === "done" || task.status === "cancelled") continue;
      if (ownerNorm && !task.owner.toLowerCase().includes(ownerNorm)) continue;

      const hasDue = Boolean(task.dueDate && isValidIsoDate(task.dueDate));
      const isOverdue =
        hasDue && compareIsoDates(task.dueDate!, todayIso) < 0;
      const isDueToday =
        hasDue && compareIsoDates(task.dueDate!, todayIso) === 0;

      const item: MyDayTaskItem = { task, project, isOverdue, isDueToday };
      if (isOverdue) {
        overdue.push(item);
      } else if (isDueToday) {
        dueToday.push(item);
      }
      if (task.status === "blocked") {
        blocked.push(item);
      } else if (task.status === "in-progress") {
        inProgress.push(item);
      }
    }

    const milestones = milestonesByProjectId.get(project.id) ?? [];
    for (const ms of milestones) {
      if (ms.status === "achieved") continue;
      const effectiveDate = ms.plannedDate ?? ms.actualDate;
      if (!effectiveDate || !isValidIsoDate(effectiveDate)) continue;
      if (compareIsoDates(effectiveDate, weekEndIso) <= 0) {
        weeklyMilestones.push({
          milestone: ms,
          project,
          effectiveDate,
          isPastDue: compareIsoDates(effectiveDate, todayIso) < 0,
        });
      }
    }
  }

  const sortByDue = (a: MyDayTaskItem, b: MyDayTaskItem) =>
    (a.task.dueDate ?? "9999-99-99").localeCompare(
      b.task.dueDate ?? "9999-99-99",
    );

  overdue.sort(sortByDue);
  dueToday.sort(sortByDue);
  inProgress.sort(sortByDue);
  blocked.sort(sortByDue);
  weeklyMilestones.sort((a, b) =>
    compareIsoDates(a.effectiveDate, b.effectiveDate),
  );

  return {
    todayIso,
    weekEndIso,
    overdue,
    dueToday,
    inProgress,
    blocked,
    weeklyMilestones,
  };
}

/**
 * Formats a Daily Note summary block using wikilinks/references so the
 * project notes remain the single source of truth.
 */
export function formatMyDayDailyNoteSection(snapshot: MyDaySnapshot): string {
  const lines: string[] = [
    `## Project Forge Focus (${snapshot.todayIso})`,
    "",
  ];

  const renderTaskRef = (item: MyDayTaskItem): string => {
    const projectLink = `[[${item.project.filePath.replace(/\.md$/i, "")}|${item.project.name}]]`;
    const due = item.task.dueDate ? ` (due ${item.task.dueDate})` : "";
    const owner = item.task.owner ? ` @${item.task.owner}` : "";
    return `- ${item.task.title}${due}${owner} — ${projectLink} (\`${item.task.id}\`)`;
  };

  if (snapshot.overdue.length > 0) {
    lines.push("### Overdue", ...snapshot.overdue.map(renderTaskRef), "");
  }
  if (snapshot.dueToday.length > 0) {
    lines.push("### Due Today", ...snapshot.dueToday.map(renderTaskRef), "");
  }
  if (snapshot.inProgress.length > 0) {
    lines.push(
      "### In Progress",
      ...snapshot.inProgress.map(renderTaskRef),
      "",
    );
  }
  if (snapshot.blocked.length > 0) {
    lines.push("### Blocked", ...snapshot.blocked.map(renderTaskRef), "");
  }
  if (snapshot.weeklyMilestones.length > 0) {
    lines.push("### Upcoming Milestones (7d)");
    for (const ms of snapshot.weeklyMilestones) {
      const projectLink = `[[${ms.project.filePath.replace(/\.md$/i, "")}|${ms.project.name}]]`;
      lines.push(
        `- ◆ ${ms.milestone.title} (${ms.effectiveDate}) — ${projectLink}`,
      );
    }
    lines.push("");
  }

  if (lines.length <= 2) {
    lines.push("_No urgent items for today._", "");
  }

  return lines.join("\n");
}
