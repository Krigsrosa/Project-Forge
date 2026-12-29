import type {
  CreateTaskInput,
  ProjectForgeSettings,
  ProjectProgressSummary,
  TaskFilter,
  TaskGroup,
  TaskGroupBy,
  TaskRecord,
  TaskSortOptions,
  TaskStatus,
  UpdateTaskInput,
} from "../models/types";
import type { MarkdownRepository } from "../storage/MarkdownRepository";
import {
  addIsoDays,
  formatLocalDateToIso,
  isValidDateRange,
  isValidIsoDate,
} from "../utils/dates";
import { generateTaskId, isValidForgeId } from "../utils/identifiers";
import { isValidProgress } from "../utils/validation";
import { normalizeNotePathList } from "./MarkdownSectionUtils";
import type { ProjectIndexer } from "./ProjectIndexer";
import { sanitizeFileName } from "./ProjectParser";
import {
  computeNextOccurrence,
  parseRecurrenceRule,
} from "./RecurrenceEngine";
import { buildTaskNoteMarkdown } from "./TaskNoteParser";
import {
  computeProjectProgressSummary,
  deleteTaskFromMarkdown,
  filterAndSortTasks,
  groupTasks,
  upsertTaskInMarkdown,
  wouldCreateDependencyCycle,
  wouldCreateParentCycle,
} from "./TaskMilestoneParser";

/**
 * Core application service for creating, editing, completing, deleting,
 * filtering, sorting, grouping, and linking tasks stored in project Markdown notes.
 */
export class TaskService {
  private readonly markdownRepo: MarkdownRepository;
  private readonly indexer: ProjectIndexer;
  private readonly getSettings: () => ProjectForgeSettings;

  constructor(
    markdownRepo: MarkdownRepository,
    indexer: ProjectIndexer,
    getSettings: () => ProjectForgeSettings,
  ) {
    this.markdownRepo = markdownRepo;
    this.indexer = indexer;
    this.getSettings = getSettings;
  }

  getTasksForProject(
    projectId: string,
    filter: TaskFilter = {},
    sort: TaskSortOptions = { field: "dueDate", direction: "asc" },
    todayIso?: string,
  ): TaskRecord[] {
    const settings = this.getSettings();
    return filterAndSortTasks(
      this.indexer.getTasksByProjectId(projectId),
      { ...filter, projectId },
      sort,
      settings.availablePriorities,
      todayIso,
    );
  }

  getAllTasks(
    filter: TaskFilter = {},
    sort: TaskSortOptions = { field: "dueDate", direction: "asc" },
    todayIso?: string,
  ): TaskRecord[] {
    const settings = this.getSettings();
    return filterAndSortTasks(
      this.indexer.getAllTasks(),
      filter,
      sort,
      settings.availablePriorities,
      todayIso,
    );
  }

  groupTasks(tasks: readonly TaskRecord[], groupBy: TaskGroupBy): TaskGroup[] {
    const nameMap = new Map<string, string>();
    for (const project of this.indexer.getAllProjects()) {
      nameMap.set(project.id, project.name);
    }
    return groupTasks(tasks, groupBy, nameMap);
  }

  getProjectProgressSummary(
    projectId: string,
    todayIso?: string,
  ): ProjectProgressSummary | null {
    const project = this.indexer.getById(projectId);
    if (!project) {
      return null;
    }
    const tasks = this.indexer.getTasksByProjectId(projectId);
    const milestones = this.indexer.getMilestonesByProjectId(projectId);
    return computeProjectProgressSummary(project, tasks, milestones, todayIso);
  }

  async createTask(
    projectId: string,
    input: CreateTaskInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TaskRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const settings = this.getSettings();

    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Task title is required.");
    }

    const startDate = normalizeDate(input.startDate, "Start date");
    const dueDate = normalizeDate(input.dueDate, "Due date");
    if (!isValidDateRange(startDate, dueDate)) {
      throw new Error("Due date cannot be earlier than start date.");
    }

    const status: TaskStatus = input.status ?? "todo";
    const completedDate =
      status === "done"
        ? (normalizeDate(input.completedDate, "Completion date") ?? todayIso)
        : normalizeDate(input.completedDate, "Completion date");

    const progress = resolveTaskProgress(status, input.progress);
    const existingTasks = this.indexer.getTasksByProjectId(project.id);
    const id = this.generateUniqueTaskId(existingTasks);
    const dependencies = normalizeDependencies(input.dependencies ?? [], id);

    if (wouldCreateDependencyCycle(existingTasks, id, dependencies)) {
      throw new Error("Task dependencies cannot form a cycle.");
    }

    const parentTaskId = normalizeParentTaskId(input.parentTaskId, id);
    if (wouldCreateParentCycle(existingTasks, id, parentTaskId)) {
      throw new Error("Task hierarchy cannot form a cycle.");
    }

    const estimatedHours = normalizeOptionalHours(
      input.estimatedHours,
      "Estimated hours",
    );
    const actualHours = normalizeOptionalHours(
      input.actualHours,
      "Actual hours",
    );
    const baselineStartDate = normalizeDate(
      input.baselineStartDate,
      "Baseline start date",
    );
    const baselineDueDate = normalizeDate(
      input.baselineDueDate,
      "Baseline due date",
    );

    const newTask: Omit<TaskRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      title,
      description: input.description?.trim() ?? "",
      status,
      category: input.category ?? "task",
      priority: input.priority?.trim() || settings.defaultPriority,
      startDate,
      dueDate,
      completedDate,
      progress,
      owner: input.owner?.trim() ?? "",
      dependencies,
      relatedNotes: normalizeNotes(input.relatedNotes ?? []),
      parentTaskId,
      estimatedHours,
      actualHours,
      baselineStartDate,
      baselineDueDate,
      recurrence: input.recurrence ?? null,
      startedDate:
        input.startedDate !== undefined
          ? input.startedDate
          : status === "in-progress"
            ? todayIso
            : null,
      cost: input.cost ?? null,
      actualCost: input.actualCost ?? null,
    };

    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) => upsertTaskInMarkdown(content, newTask),
    );

    await this.indexer.indexFileContent(file, updatedMarkdown);
    const indexed = this.indexer
      .getTasksByProjectId(project.id)
      .find((t) => t.id === id);
    if (!indexed) {
      throw new Error("Task was written to Markdown but could not be indexed.");
    }
    return indexed;
  }

  async updateTask(
    projectId: string,
    taskId: string,
    updates: UpdateTaskInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TaskRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingTasks = this.indexer.getTasksByProjectId(project.id);
    const existing = existingTasks.find((t) => t.id === taskId);

    if (!existing) {
      throw new Error(
        `Task "${taskId}" not found in project "${project.name}".`,
      );
    }

    const title =
      updates.title !== undefined ? updates.title.trim() : existing.title;
    if (title.length === 0) {
      throw new Error("Task title cannot be empty.");
    }

    const startDate =
      updates.startDate !== undefined
        ? normalizeDate(updates.startDate, "Start date")
        : existing.startDate;
    const dueDate =
      updates.dueDate !== undefined
        ? normalizeDate(updates.dueDate, "Due date")
        : existing.dueDate;

    if (!isValidDateRange(startDate, dueDate)) {
      throw new Error("Due date cannot be earlier than start date.");
    }

    const status: TaskStatus = updates.status ?? existing.status;

    let completedDate: string | null;
    if (updates.completedDate !== undefined) {
      completedDate = normalizeDate(updates.completedDate, "Completion date");
    } else if (status === "done" && existing.status !== "done") {
      completedDate = existing.completedDate ?? todayIso;
    } else if (status !== "done" && existing.status === "done") {
      completedDate = null;
    } else {
      completedDate = existing.completedDate;
    }

    const progress =
      updates.progress !== undefined
        ? resolveTaskProgress(status, updates.progress)
        : status === "done"
          ? 100
          : existing.status === "done"
            ? 0
            : existing.progress;

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueTaskId(existingTasks);

    const dependencies =
      updates.dependencies !== undefined
        ? normalizeDependencies(updates.dependencies, persistentId)
        : existing.dependencies;

    if (wouldCreateDependencyCycle(existingTasks, persistentId, dependencies)) {
      throw new Error("Task dependencies cannot form a cycle.");
    }

    const parentTaskId =
      updates.parentTaskId !== undefined
        ? normalizeParentTaskId(updates.parentTaskId, persistentId)
        : (existing.parentTaskId ?? null);

    if (wouldCreateParentCycle(existingTasks, persistentId, parentTaskId)) {
      throw new Error("Task hierarchy cannot form a cycle.");
    }

    const estimatedHours =
      updates.estimatedHours !== undefined
        ? normalizeOptionalHours(updates.estimatedHours, "Estimated hours")
        : (existing.estimatedHours ?? null);

    const actualHours =
      updates.actualHours !== undefined
        ? normalizeOptionalHours(updates.actualHours, "Actual hours")
        : (existing.actualHours ?? null);

    const baselineStartDate =
      updates.baselineStartDate !== undefined
        ? normalizeDate(updates.baselineStartDate, "Baseline start date")
        : (existing.baselineStartDate ?? null);

    const baselineDueDate =
      updates.baselineDueDate !== undefined
        ? normalizeDate(updates.baselineDueDate, "Baseline due date")
        : (existing.baselineDueDate ?? null);

    const nextTask: Omit<TaskRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      title,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existing.description,
      status,
      category: updates.category ?? existing.category ?? "task",
      priority:
        updates.priority !== undefined && updates.priority.trim().length > 0
          ? updates.priority.trim()
          : existing.priority,
      startDate,
      dueDate,
      completedDate,
      progress,
      owner:
        updates.owner !== undefined ? updates.owner.trim() : existing.owner,
      dependencies,
      relatedNotes:
        updates.relatedNotes !== undefined
          ? normalizeNotes(updates.relatedNotes)
          : existing.relatedNotes,
      parentTaskId,
      estimatedHours,
      actualHours,
      baselineStartDate,
      baselineDueDate,
      recurrence:
        updates.recurrence !== undefined
          ? updates.recurrence
          : (existing.recurrence ?? null),
      startedDate:
        updates.startedDate !== undefined
          ? updates.startedDate
          : status === "in-progress" && !existing.startedDate
            ? todayIso
            : (existing.startedDate ?? null),
      cost:
        updates.cost !== undefined ? updates.cost : (existing.cost ?? null),
      actualCost:
        updates.actualCost !== undefined
          ? updates.actualCost
          : (existing.actualCost ?? null),
    };

    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) => upsertTaskInMarkdown(content, nextTask, existing.lineIndex),
    );

    await this.indexer.indexFileContent(file, updatedMarkdown);
    const indexed = this.indexer
      .getTasksByProjectId(project.id)
      .find((t) => t.id === persistentId);
    if (!indexed) {
      throw new Error("Task was updated in Markdown but could not be indexed.");
    }
    return indexed;
  }

  async toggleTaskCompletion(
    projectId: string,
    taskId: string,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TaskRecord> {
    const existing = this.indexer
      .getTasksByProjectId(projectId)
      .find((t) => t.id === taskId);
    if (!existing) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    const nextStatus: TaskStatus = existing.status === "done" ? "todo" : "done";
    const updated = await this.updateTask(
      projectId,
      taskId,
      {
        status: nextStatus,
        progress: nextStatus === "done" ? 100 : 0,
        completedDate: nextStatus === "done" ? todayIso : null,
      },
      todayIso,
    );

    // Feature B.8: Spawn next instance when completing a recurring task
    if (nextStatus === "done" && existing.recurrence) {
      const rule = parseRecurrenceRule(existing.recurrence);
      if (rule) {
        const settings = this.getSettings();
        const calendar = {
          workingDays: settings.workingDays,
          holidays: settings.holidays,
        };
        const anchorDue = existing.dueDate ?? todayIso;
        const nextDue = computeNextOccurrence(anchorDue, rule, calendar);
        const nextStart = existing.startDate
          ? computeNextOccurrence(existing.startDate, rule, calendar)
          : null;
        await this.createTask(projectId, {
          title: existing.title,
          description: existing.description,
          status: "todo",
          category: existing.category,
          priority: existing.priority,
          startDate: nextStart,
          dueDate: nextDue,
          owner: existing.owner,
          estimatedHours: existing.estimatedHours ?? null,
          cost: existing.cost ?? null,
          recurrence: existing.recurrence,
          relatedNotes: existing.relatedNotes,
        });
      }
    }

    return updated;
  }

  async deleteTask(projectId: string, taskId: string): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getTasksByProjectId(project.id)
      .find((t) => t.id === taskId);
    if (!existing) {
      return false;
    }

    let wasDeleted = false;
    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) => {
        const result = deleteTaskFromMarkdown(
          content,
          existing.id,
          existing.lineIndex,
        );
        wasDeleted = result.deleted;
        return result.content;
      },
    );

    if (wasDeleted) {
      await this.indexer.indexFileContent(file, updatedMarkdown);
    }
    return wasDeleted;
  }

  async openLinkedNote(
    projectId: string,
    linkTarget: string,
    newLeaf = false,
  ): Promise<void> {
    const project = this.indexer.getById(projectId);
    await this.markdownRepo.openLinkedNote(
      linkTarget,
      project?.filePath ?? "",
      newLeaf,
    );
  }

  getTasksByProject(projectId: string): TaskRecord[] {
    return this.getTasksForProject(projectId);
  }

  getTaskById(projectId: string, taskId: string): TaskRecord | null {
    return (
      this.indexer
        .getTasksByProjectId(projectId)
        .find((t) => t.id === taskId) ?? null
    );
  }

  /**
   * Promotes an inline task to a standalone Task-per-Note file (`type: task`,
   * `project_id: pf-*`, `project_forge_id: pft-*`) under `<projectFolder>/tasks/`
   * while removing the inline checklist line to keep a single source of truth.
   */
  async promoteTaskToNote(
    projectId: string,
    taskId: string,
    createFile: (
      folder: string,
      fileName: string,
      content: string,
    ) => Promise<{ path: string }>,
  ): Promise<string> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.getTaskById(projectId, taskId);
    if (!existing) {
      throw new Error(`Task "${taskId}" not found.`);
    }
    if (existing.storageMode === "note" && existing.noteFilePath) {
      return existing.noteFilePath;
    }

    const tasksFolder = project.folderPath
      ? `${project.folderPath}/tasks`
      : "Tasks";
    const fileName = sanitizeFileName(`${existing.title} (${existing.id})`);
    const markdown = buildTaskNoteMarkdown(
      existing,
      project.name,
      project.filePath,
    );
    const created = await createFile(tasksFolder, fileName, markdown);

    await this.markdownRepo.processMarkdown(file, (content) => {
      const removed = deleteTaskFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      return removed.content;
    });
    await this.indexer.rebuildIndex();
    return created.path;
  }

  /**
   * Applies bulk updates (status, priority, owner, category, or date shift)
   * across multiple tasks.
   */
  async bulkUpdateTasks(
    items: ReadonlyArray<{ projectId: string; taskId: string }>,
    updates: {
      status?: TaskRecord["status"];
      priority?: string;
      owner?: string;
      category?: TaskRecord["category"];
      shiftDays?: number;
    },
  ): Promise<number> {
    let updatedCount = 0;
    for (const { projectId, taskId } of items) {
      const existing = this.getTaskById(projectId, taskId);
      if (!existing) continue;
      const patch: UpdateTaskInput = {};
      if (updates.status !== undefined) patch.status = updates.status;
      if (updates.priority !== undefined) patch.priority = updates.priority;
      if (updates.owner !== undefined) patch.owner = updates.owner;
      if (updates.category !== undefined) patch.category = updates.category;
      if (updates.shiftDays && updates.shiftDays !== 0) {
        if (existing.startDate) {
          patch.startDate = addIsoDays(existing.startDate, updates.shiftDays);
        }
        if (existing.dueDate) {
          patch.dueDate = addIsoDays(existing.dueDate, updates.shiftDays);
        }
      }
      await this.updateTask(projectId, taskId, patch);
      updatedCount += 1;
    }
    return updatedCount;
  }

  private requireProjectFile(projectId: string) {
    const project = this.indexer.getById(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }
    const file = this.markdownRepo.getFileByPath(project.filePath);
    if (!file) {
      throw new Error(
        `Project Markdown file "${project.filePath}" could not be found.`,
      );
    }
    return { project, file };
  }

  private generateUniqueTaskId(existingTasks: readonly TaskRecord[]): string {
    const used = new Set(existingTasks.map((t) => t.id));
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateTaskId();
      if (!used.has(candidate)) {
        return candidate;
      }
    }
    return generateTaskId();
  }
}

function normalizeDate(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!isValidIsoDate(trimmed)) {
    throw new Error(`${label} must be a valid YYYY-MM-DD date.`);
  }
  return trimmed;
}

function resolveTaskProgress(
  status: TaskStatus,
  rawProgress: number | null | undefined,
): number {
  if (status === "done") return 100;
  if (rawProgress === undefined || rawProgress === null) return 0;
  const rounded = Math.round(rawProgress);
  if (!isValidProgress(rounded)) {
    throw new Error("Task progress must be a number between 0 and 100.");
  }
  return rounded;
}

function normalizeDependencies(
  deps: readonly string[],
  selfId: string,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of deps) {
    const cleaned = raw.trim();
    if (cleaned === selfId) {
      throw new Error("A task cannot depend on itself.");
    }
    if (cleaned.length === 0) continue;
    if (!isValidForgeId(cleaned, "pft")) {
      throw new Error(
        `Invalid task dependency ID "${cleaned}". Expected "pft-..." format.`,
      );
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function normalizeNotes(notes: readonly string[]): string[] {
  return normalizeNotePathList(notes);
}

function normalizeParentTaskId(
  raw: string | null | undefined,
  selfId: string,
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const cleaned = raw.trim();
  if (cleaned.length === 0) {
    return null;
  }
  if (cleaned === selfId) {
    throw new Error("A task cannot be its own parent.");
  }
  if (!isValidForgeId(cleaned, "pft")) {
    throw new Error(
      `Invalid parent task ID "${cleaned}". Expected "pft-..." format.`,
    );
  }
  return cleaned;
}

function normalizeOptionalHours(
  raw: number | null | undefined,
  label: string,
): number | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (!Number.isFinite(raw) || raw < 0) {
    throw new Error(`${label} must be a non-negative number.`);
  }
  return Math.round(raw * 100) / 100;
}
