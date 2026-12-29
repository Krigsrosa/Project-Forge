import type {
  LabTestRecord,
  MilestoneRecord,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../models/types";
import { addIsoDays, isValidIsoDate } from "../utils/dates";

/**
 * Portable 100%-offline exporters (Feature C.13):
 * - iCalendar (`.ics`, RFC 5545)
 * - Mermaid Gantt (`gantt`)
 * - CSV (RFC 4180) for Portfolio, Tasks, Risks, and Lab Tests
 */

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function toIcsDate(isoDate: string): string {
  return isoDate.replace(/-/g, "");
}

/**
 * Generates an RFC 5545 `.ics` calendar file for tasks and milestones.
 */
export function exportToIcs(
  calendarName: string,
  projectsById: ReadonlyMap<string, ProjectRecord>,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Project Forge//Obsidian Plugin//EN",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
  ];

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");

  for (const task of tasks) {
    if (task.status === "cancelled") continue;
    const due = task.dueDate ?? task.startDate;
    if (!due || !isValidIsoDate(due)) continue;
    const start = task.startDate && isValidIsoDate(task.startDate) ? task.startDate : due;
    const dtEnd = addIsoDays(due, 1); // ICS DATE DTEND is exclusive
    const project = projectsById.get(task.projectId);
    const summary = project ? `[${project.name}] ${task.title}` : task.title;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${task.id}@project-forge`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${toIcsDate(start)}`,
      `DTEND;VALUE=DATE:${toIcsDate(dtEnd)}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `STATUS:${task.status === "done" ? "COMPLETED" : "CONFIRMED"}`,
      task.description ? `DESCRIPTION:${escapeIcsText(task.description)}` : "",
      "END:VEVENT",
    );
  }

  for (const ms of milestones) {
    const d = ms.plannedDate ?? ms.actualDate;
    if (!d || !isValidIsoDate(d)) continue;
    const project = projectsById.get(ms.projectId);
    const summary = project
      ? `◆ [${project.name}] ${ms.title}`
      : `◆ ${ms.title}`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ms.id}@project-forge`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${toIcsDate(d)}`,
      `DTEND;VALUE=DATE:${toIcsDate(addIsoDays(d, 1))}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return lines.filter((l) => l.length > 0).join("\r\n") + "\r\n";
}

/**
 * Generates a Mermaid `gantt` diagram block from a project's tasks & milestones.
 */
export function exportGanttToMermaid(
  project: ProjectRecord,
  tasks: readonly TaskRecord[],
  milestones: readonly MilestoneRecord[],
): string {
  const safeTitle = project.name.replace(/[:\r\n]/g, " ").trim();
  const lines: string[] = [
    "```mermaid",
    "gantt",
    `    title ${safeTitle}`,
    "    dateFormat YYYY-MM-DD",
    "    section Tasks",
  ];

  for (const task of tasks) {
    if (task.status === "cancelled") continue;
    const start = task.startDate ?? task.dueDate;
    const end = task.dueDate ?? task.startDate;
    if (!start || !end) continue;
    const statusTag =
      task.status === "done"
        ? "done, "
        : task.status === "in-progress"
          ? "active, "
          : task.status === "blocked"
            ? "crit, "
            : "";
    const label = task.title.replace(/[:,\r\n]/g, " ").trim();
    lines.push(`    ${label} :${statusTag}${task.id}, ${start}, ${end}`);
  }

  const datedMilestones = milestones.filter(
    (m) => (m.plannedDate ?? m.actualDate) !== null,
  );
  if (datedMilestones.length > 0) {
    lines.push("    section Milestones");
    for (const ms of datedMilestones) {
      const d = (ms.plannedDate ?? ms.actualDate)!;
      const label = ms.title.replace(/[:,\r\n]/g, " ").trim();
      lines.push(`    ${label} :milestone, ${ms.id}, ${d}, 0d`);
    }
  }

  lines.push("```");
  return lines.join("\n");
}

function csvCell(value: unknown): string {
  const str =
    value === null || value === undefined
      ? ""
      : Array.isArray(value)
        ? value.join("; ")
        : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ];
  return lines.join("\r\n") + "\r\n";
}

export function exportProjectsToCsv(projects: readonly ProjectRecord[]): string {
  return buildCsv(
    [
      "ID",
      "Name",
      "Category",
      "Status",
      "Priority",
      "Start Date",
      "End Date",
      "Progress",
      "Owner",
      "Budget",
      "Currency",
      "Tags",
    ],
    projects.map((p) => [
      p.id,
      p.name,
      p.category,
      p.status,
      p.priority,
      p.startDate ?? "",
      p.endDate ?? "",
      p.progress ?? "",
      p.owner,
      p.budget ?? "",
      p.currency ?? "",
      p.tags,
    ]),
  );
}

export function exportTasksToCsv(tasks: readonly TaskRecord[]): string {
  return buildCsv(
    [
      "ID",
      "Project ID",
      "Title",
      "Status",
      "Category",
      "Priority",
      "Start Date",
      "Due Date",
      "Completed Date",
      "Progress",
      "Owner",
      "Est Hours",
      "Actual Hours",
      "Cost",
      "Actual Cost",
      "Repeat",
    ],
    tasks.map((t) => [
      t.id,
      t.projectId,
      t.title,
      t.status,
      t.category ?? "task",
      t.priority,
      t.startDate ?? "",
      t.dueDate ?? "",
      t.completedDate ?? "",
      t.progress,
      t.owner,
      t.estimatedHours ?? "",
      t.actualHours ?? "",
      t.cost ?? "",
      t.actualCost ?? "",
      t.recurrence ?? "",
    ]),
  );
}

export function exportRisksToCsv(risks: readonly RiskRecord[]): string {
  return buildCsv(
    ["ID", "Project ID", "Description", "Probability", "Impact", "Status", "Owner", "Mitigation"],
    risks.map((r) => [
      r.id,
      r.projectId,
      r.description,
      r.probability,
      r.impact,
      r.status,
      r.owner,
      r.mitigation,
    ]),
  );
}

export function exportLabTestsToCsv(tests: readonly LabTestRecord[]): string {
  return buildCsv(
    ["ID", "Project ID", "Code", "Title", "Status", "Start Date", "Expected End", "Actual End", "Report Note"],
    tests.map((l) => [
      l.id,
      l.projectId,
      l.code,
      l.title,
      l.status,
      l.startDate ?? "",
      l.expectedEndDate ?? "",
      l.actualEndDate ?? "",
      l.reportNote ?? "",
    ]),
  );
}
