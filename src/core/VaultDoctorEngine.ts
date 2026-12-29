import type {
  DecisionRecord,
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../models/types";
import { isValidDateRange, isValidIsoDate } from "../utils/dates";
import { wouldCreateDependencyCycle, wouldCreateParentCycle } from "./TaskMilestoneParser";

/**
 * Pure vault diagnostic engine ("Project Doctor / Vault Audit", Feature D.3).
 * Detects duplicate IDs, broken dependencies/cycles, broken wikilinks, and
 * invalid date ranges across all projects, with safe auto-fix descriptors.
 */

export type DoctorIssueKind =
  | "duplicate-project-id"
  | "duplicate-task-id"
  | "broken-dependency"
  | "dependency-cycle"
  | "parent-cycle"
  | "invalid-date-range"
  | "broken-wikilink";

export type DoctorSeverity = "error" | "warning";

export interface DoctorIssue {
  id: string;
  kind: DoctorIssueKind;
  severity: DoctorSeverity;
  projectId: string | null;
  projectName: string;
  entityId?: string;
  message: string;
  autoFixable: boolean;
  fixDescription?: string;
  meta?: Record<string, string>;
}

export interface VaultDoctorInput {
  projects: readonly ProjectRecord[];
  duplicateProjectIds: ReadonlyMap<string, readonly string[]>;
  tasksByProjectId: ReadonlyMap<string, readonly TaskRecord[]>;
  milestonesByProjectId: ReadonlyMap<string, readonly MilestoneRecord[]>;
  decisionsByProjectId: ReadonlyMap<string, readonly DecisionRecord[]>;
  resolveLinkExists: (linkTarget: string, sourcePath: string) => boolean;
}

export function runVaultDoctorAudit(input: VaultDoctorInput): DoctorIssue[] {
  const issues: DoctorIssue[] = [];
  let seq = 1;

  // 1. Duplicate project IDs
  for (const [projectId, paths] of input.duplicateProjectIds.entries()) {
    if (paths.length > 1) {
      issues.push({
        id: `doc-${seq++}`,
        kind: "duplicate-project-id",
        severity: "error",
        projectId,
        projectName: projectId,
        message: `Duplicate project_forge_id "${projectId}" found in ${paths.length} notes: ${paths.join(", ")}`,
        autoFixable: false,
      });
    }
  }

  for (const project of input.projects) {
    // 2. Project date range sanity
    if (
      (project.startDate && !isValidIsoDate(project.startDate)) ||
      (project.endDate && !isValidIsoDate(project.endDate)) ||
      !isValidDateRange(project.startDate, project.endDate)
    ) {
      issues.push({
        id: `doc-${seq++}`,
        kind: "invalid-date-range",
        severity: "error",
        projectId: project.id,
        projectName: project.name,
        message: `Project "${project.name}" has an invalid date range (${project.startDate ?? "none"} → ${project.endDate ?? "none"}).`,
        autoFixable: false,
      });
    }

    const tasks = input.tasksByProjectId.get(project.id) ?? [];
    const taskIdCounts = new Map<string, number>();
    const taskIdSet = new Set<string>();
    for (const t of tasks) {
      taskIdSet.add(t.id);
      taskIdCounts.set(t.id, (taskIdCounts.get(t.id) ?? 0) + 1);
    }

    // 3. Duplicate task IDs within project
    for (const [taskId, count] of taskIdCounts.entries()) {
      if (count > 1) {
        issues.push({
          id: `doc-${seq++}`,
          kind: "duplicate-task-id",
          severity: "error",
          projectId: project.id,
          projectName: project.name,
          entityId: taskId,
          message: `Duplicate task ID "${taskId}" appears ${count} times in "${project.name}".`,
          autoFixable: false,
        });
      }
    }

    // 4. Task dependencies, cycles, WBS cycles, dates, and wikilinks
    for (const task of tasks) {
      if (!isValidDateRange(task.startDate, task.dueDate)) {
        issues.push({
          id: `doc-${seq++}`,
          kind: "invalid-date-range",
          severity: "warning",
          projectId: project.id,
          projectName: project.name,
          entityId: task.id,
          message: `Task "${task.title}" (${task.id}) has start date after due date (${task.startDate} > ${task.dueDate}).`,
          autoFixable: true,
          fixDescription: "Swap start and due dates",
        });
      }

      for (const dep of task.dependencies) {
        const cleanDepId = dep.split(":")[0]?.replace(/[+-]\d+d$/i, "") ?? dep;
        if (!taskIdSet.has(cleanDepId)) {
          issues.push({
            id: `doc-${seq++}`,
            kind: "broken-dependency",
            severity: "warning",
            projectId: project.id,
            projectName: project.name,
            entityId: task.id,
            message: `Task "${task.title}" depends on missing task "${cleanDepId}".`,
            autoFixable: true,
            fixDescription: `Remove broken dependency "${dep}"`,
            meta: { dep },
          });
        }
      }

      if (
        task.dependencies.length > 0 &&
        wouldCreateDependencyCycle(tasks, task.id, task.dependencies)
      ) {
        issues.push({
          id: `doc-${seq++}`,
          kind: "dependency-cycle",
          severity: "error",
          projectId: project.id,
          projectName: project.name,
          entityId: task.id,
          message: `Task "${task.title}" (${task.id}) is part of a circular dependency chain.`,
          autoFixable: false,
        });
      }

      if (
        task.parentTaskId &&
        wouldCreateParentCycle(tasks, task.id, task.parentTaskId)
      ) {
        issues.push({
          id: `doc-${seq++}`,
          kind: "parent-cycle",
          severity: "error",
          projectId: project.id,
          projectName: project.name,
          entityId: task.id,
          message: `Task "${task.title}" (${task.id}) forms a WBS parent cycle with "${task.parentTaskId}".`,
          autoFixable: true,
          fixDescription: "Clear invalid parent reference",
        });
      }

      for (const link of task.relatedNotes) {
        if (!input.resolveLinkExists(link, project.filePath)) {
          issues.push({
            id: `doc-${seq++}`,
            kind: "broken-wikilink",
            severity: "warning",
            projectId: project.id,
            projectName: project.name,
            entityId: task.id,
            message: `Task "${task.title}" references unresolved note [[${link}]].`,
            autoFixable: false,
          });
        }
      }
    }

    // 5. Broken wikilinks in decisions
    const decisions = input.decisionsByProjectId.get(project.id) ?? [];
    for (const dec of decisions) {
      for (const link of dec.relatedNotes) {
        if (!input.resolveLinkExists(link, project.filePath)) {
          issues.push({
            id: `doc-${seq++}`,
            kind: "broken-wikilink",
            severity: "warning",
            projectId: project.id,
            projectName: project.name,
            entityId: dec.id,
            message: `Decision "${dec.title}" references unresolved note [[${link}]].`,
            autoFixable: false,
          });
        }
      }
    }
  }

  return issues;
}
