import type { TFile } from "obsidian";
import { parseExternalLinksFromMarkdown } from "../integrations/ExternalLinkParser";
import type {
  ChangeLogEntry,
  DecisionRecord,
  ExternalLinkRecord,
  GalleryRecord,
  IssueRecord,
  LabTestRecord,
  MilestoneRecord,
  ProjectForgeSettings,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../models/types";
import type { FrontmatterRepository } from "../storage/FrontmatterRepository";
import { normalizeFolderPath } from "../utils/validation";
import {
  parseChangeLogFromMarkdown,
  parseIssuesFromMarkdown,
  parseRisksFromMarkdown,
} from "./AdvancedPmParser";
import type { EventBus } from "./EventBus";
import { parseGalleryFromMarkdown } from "./GalleryParser";
import {
  parseDecisionsFromMarkdown,
  parseLabTestsFromMarkdown,
} from "./KnowledgeParser";
import { isPathInScope, parseProjectFromFrontmatter } from "./ProjectParser";
import {
  parseMilestonesFromMarkdown,
  parseTasksFromMarkdown,
} from "./TaskMilestoneParser";
import { parseTaskFromNoteFrontmatter } from "./TaskNoteParser";

/**
 * Ephemeral, 100% reconstructable in-memory index of all recognized Project
 * Forge notes, tasks, milestones, decisions, lab tests, risks, issues, change
 * logs, and external links in the vault. Never acts as an authoritative
 * database — Markdown files remain the single source of truth.
 */
export class ProjectIndexer {
  private readonly repository: FrontmatterRepository;
  private readonly eventBus: EventBus;
  private readonly getSettings: () => ProjectForgeSettings;

  private readonly byPath = new Map<string, ProjectRecord>();
  private readonly pathById = new Map<string, string>();
  private readonly frontmatterByPath = new Map<
    string,
    Record<string, unknown>
  >();
  private readonly tasksByProjectId = new Map<string, TaskRecord[]>();
  private readonly milestonesByProjectId = new Map<string, MilestoneRecord[]>();
  private readonly decisionsByProjectId = new Map<string, DecisionRecord[]>();
  private readonly labTestsByProjectId = new Map<string, LabTestRecord[]>();
  private readonly risksByProjectId = new Map<string, RiskRecord[]>();
  private readonly issuesByProjectId = new Map<string, IssueRecord[]>();
  private readonly changeLogByProjectId = new Map<string, ChangeLogEntry[]>();
  private readonly linksByProjectId = new Map<string, ExternalLinkRecord[]>();
  private readonly galleryByProjectId = new Map<string, GalleryRecord[]>();
  private readonly duplicateProjectIds = new Map<string, string[]>();
  private readonly noteTasksByPath = new Map<string, TaskRecord>();
  private rebuildGeneration = 0;

  constructor(
    repository: FrontmatterRepository,
    eventBus: EventBus,
    getSettings: () => ProjectForgeSettings,
  ) {
    this.repository = repository;
    this.eventBus = eventBus;
    this.getSettings = getSettings;
  }

  /**
   * Rebuilds the entire in-memory project, task, milestone, risk, issue,
   * change log, and external link index from current vault files.
   */
  async rebuildIndex(): Promise<ProjectRecord[]> {
    const generation = ++this.rebuildGeneration;
    const files = this.repository.getMarkdownFiles();
    const reverseLinksMap = this.repository.buildReverseLinksMap();

    const nextByPath = new Map<string, ProjectRecord>();
    const nextPathById = new Map<string, string>();
    const nextFrontmatterByPath = new Map<string, Record<string, unknown>>();
    const nextTasksByProjectId = new Map<string, TaskRecord[]>();
    const nextMilestonesByProjectId = new Map<string, MilestoneRecord[]>();
    const nextDecisionsByProjectId = new Map<string, DecisionRecord[]>();
    const nextLabTestsByProjectId = new Map<string, LabTestRecord[]>();
    const nextRisksByProjectId = new Map<string, RiskRecord[]>();
    const nextIssuesByProjectId = new Map<string, IssueRecord[]>();
    const nextChangeLogByProjectId = new Map<string, ChangeLogEntry[]>();
    const nextLinksByProjectId = new Map<string, ExternalLinkRecord[]>();
    const nextGalleryByProjectId = new Map<string, GalleryRecord[]>();
    const nextDuplicateIds = new Map<string, string[]>();
    const nextNoteTasksByPath = new Map<string, TaskRecord>();
    const settings = this.getSettings();

    for (const file of files) {
      if (generation !== this.rebuildGeneration) {
        return this.getAllProjects();
      }
      const parsed = await this.parseFileForIndex(
        file,
        undefined,
        undefined,
        reverseLinksMap,
      );
      if (!parsed) {
        const fm = this.repository.readFrontmatter(file);
        const noteTask = parseTaskFromNoteFrontmatter(
          normalizeFolderPath(file.path),
          file.basename,
          fm,
          settings.defaultPriority,
        );
        if (noteTask) {
          nextNoteTasksByPath.set(normalizeFolderPath(file.path), noteTask);
        }
        continue;
      }
      const {
        normalizedPath,
        frontmatter,
        record,
        tasks,
        milestones,
        decisions,
        labTests,
        risks,
        issues,
        changeLog,
        externalLinks,
        gallery,
      } = parsed;

      nextFrontmatterByPath.set(normalizedPath, frontmatter);
      nextByPath.set(normalizedPath, record);

      const existingPathForId = nextPathById.get(record.id);
      if (existingPathForId && existingPathForId !== normalizedPath) {
        const dupList = nextDuplicateIds.get(record.id) ?? [existingPathForId];
        if (!dupList.includes(normalizedPath)) {
          dupList.push(normalizedPath);
        }
        nextDuplicateIds.set(record.id, dupList);
      } else {
        nextPathById.set(record.id, normalizedPath);
        nextTasksByProjectId.set(record.id, tasks);
        nextMilestonesByProjectId.set(record.id, milestones);
        nextDecisionsByProjectId.set(record.id, decisions);
        nextLabTestsByProjectId.set(record.id, labTests);
        nextRisksByProjectId.set(record.id, risks);
        nextIssuesByProjectId.set(record.id, issues);
        nextChangeLogByProjectId.set(record.id, changeLog);
        nextLinksByProjectId.set(record.id, externalLinks);
        nextGalleryByProjectId.set(record.id, gallery);
      }
    }

    if (generation !== this.rebuildGeneration) {
      return this.getAllProjects();
    }

    this.byPath.clear();
    for (const [k, v] of nextByPath) this.byPath.set(k, v);
    this.pathById.clear();
    for (const [k, v] of nextPathById) this.pathById.set(k, v);
    this.frontmatterByPath.clear();
    for (const [k, v] of nextFrontmatterByPath)
      this.frontmatterByPath.set(k, v);
    this.tasksByProjectId.clear();
    for (const [k, v] of nextTasksByProjectId) this.tasksByProjectId.set(k, v);
    this.milestonesByProjectId.clear();
    for (const [k, v] of nextMilestonesByProjectId)
      this.milestonesByProjectId.set(k, v);
    this.decisionsByProjectId.clear();
    for (const [k, v] of nextDecisionsByProjectId)
      this.decisionsByProjectId.set(k, v);
    this.labTestsByProjectId.clear();
    for (const [k, v] of nextLabTestsByProjectId)
      this.labTestsByProjectId.set(k, v);
    this.risksByProjectId.clear();
    for (const [k, v] of nextRisksByProjectId) this.risksByProjectId.set(k, v);
    this.issuesByProjectId.clear();
    for (const [k, v] of nextIssuesByProjectId)
      this.issuesByProjectId.set(k, v);
    this.changeLogByProjectId.clear();
    for (const [k, v] of nextChangeLogByProjectId)
      this.changeLogByProjectId.set(k, v);
    this.linksByProjectId.clear();
    for (const [k, v] of nextLinksByProjectId) this.linksByProjectId.set(k, v);
    this.galleryByProjectId.clear();
    for (const [k, v] of nextGalleryByProjectId)
      this.galleryByProjectId.set(k, v);
    this.duplicateProjectIds.clear();
    for (const [k, v] of nextDuplicateIds) this.duplicateProjectIds.set(k, v);
    this.noteTasksByPath.clear();
    for (const [k, v] of nextNoteTasksByPath) this.noteTasksByPath.set(k, v);

    const projects = this.getAllProjects();
    this.eventBus.emit("projects:changed", { count: projects.length });
    return projects;
  }

  /**
   * Incrementally indexes or removes a single Markdown file when Obsidian's
   * metadata cache or vault notifies of a change.
   */
  async indexFile(
    file: TFile,
    overrideFrontmatter?: Record<string, unknown> | null,
    overrideContent?: string,
  ): Promise<ProjectRecord | null> {
    const normalizedPath = normalizeFolderPath(file.path);
    const previous = this.byPath.get(normalizedPath);

    const record = await this.indexFileInternal(
      file,
      overrideFrontmatter,
      overrideContent,
    );

    if (previous && !record) {
      this.eventBus.emit("project:deleted", {
        filePath: normalizedPath,
        projectId: previous.id,
      });
    }

    if (record) {
      this.eventBus.emit("tasks:changed", {
        projectId: record.id,
        tasks: this.getTasksByProjectId(record.id),
      });
      this.eventBus.emit("milestones:changed", {
        projectId: record.id,
        milestones: this.getMilestonesByProjectId(record.id),
      });
    }

    if (previous || record) {
      this.eventBus.emit("projects:changed", { count: this.byPath.size });
    }

    return record;
  }

  /**
   * Re-indexes a project file's Markdown body (tasks, milestones, decisions)
   * without dropping the project if Obsidian's async MetadataCache has not yet
   * finished populating frontmatter for a newly created file.
   */
  async indexFileContent(
    file: TFile,
    overrideContent?: string,
  ): Promise<ProjectRecord | null> {
    const normalizedPath = normalizeFolderPath(file.path);
    const liveFm = this.repository.readFrontmatter(file);
    const fallbackFm = this.frontmatterByPath.get(normalizedPath) ?? null;
    const effectiveFm = liveFm ?? fallbackFm;
    if (!effectiveFm) {
      return null;
    }
    return this.indexFile(file, effectiveFm, overrideContent);
  }

  /**
   * Removes a deleted Markdown file from the in-memory index.
   */
  removePath(filePath: string): boolean {
    const normalizedPath = normalizeFolderPath(filePath);
    const existing = this.byPath.get(normalizedPath);
    this.frontmatterByPath.delete(normalizedPath);
    const hadNoteTask = this.noteTasksByPath.delete(normalizedPath);
    if (!existing) {
      if (hadNoteTask) {
        this.eventBus.emit("projects:changed", { count: this.byPath.size });
      }
      return hadNoteTask;
    }

    this.byPath.delete(normalizedPath);
    if (this.pathById.get(existing.id) === normalizedPath) {
      this.pathById.delete(existing.id);
      this.tasksByProjectId.delete(existing.id);
      this.milestonesByProjectId.delete(existing.id);
      this.decisionsByProjectId.delete(existing.id);
      this.labTestsByProjectId.delete(existing.id);
      this.risksByProjectId.delete(existing.id);
      this.issuesByProjectId.delete(existing.id);
      this.changeLogByProjectId.delete(existing.id);
      this.linksByProjectId.delete(existing.id);
      this.galleryByProjectId.delete(existing.id);
    }
    this.removePathFromDuplicates(existing.id, normalizedPath);

    this.eventBus.emit("project:deleted", {
      filePath: normalizedPath,
      projectId: existing.id,
    });
    this.eventBus.emit("projects:changed", { count: this.byPath.size });
    return true;
  }

  /**
   * Updates index entries cleanly when a Markdown file is renamed or moved.
   */
  async handleRename(file: TFile, oldPath: string): Promise<void> {
    const normalizedOld = normalizeFolderPath(oldPath);
    const existing = this.byPath.get(normalizedOld);
    const cachedFm = this.frontmatterByPath.get(normalizedOld);
    this.frontmatterByPath.delete(normalizedOld);
    if (existing) {
      this.byPath.delete(normalizedOld);
      if (this.pathById.get(existing.id) === normalizedOld) {
        this.pathById.delete(existing.id);
        this.tasksByProjectId.delete(existing.id);
        this.milestonesByProjectId.delete(existing.id);
        this.decisionsByProjectId.delete(existing.id);
        this.labTestsByProjectId.delete(existing.id);
        this.risksByProjectId.delete(existing.id);
        this.issuesByProjectId.delete(existing.id);
        this.changeLogByProjectId.delete(existing.id);
        this.linksByProjectId.delete(existing.id);
      }
      this.removePathFromDuplicates(existing.id, normalizedOld);
    }

    const liveFm = this.repository.readFrontmatter(file);
    await this.indexFileInternal(file, liveFm ?? cachedFm ?? undefined);

    if (existing || this.byPath.has(normalizeFolderPath(file.path))) {
      this.eventBus.emit("projects:changed", { count: this.byPath.size });
    }
  }

  getAllProjects(): ProjectRecord[] {
    return [...this.byPath.values()];
  }

  getByPath(filePath: string): ProjectRecord | null {
    return this.byPath.get(normalizeFolderPath(filePath)) ?? null;
  }

  getCachedFrontmatter(filePath: string): Record<string, unknown> | null {
    const cached = this.frontmatterByPath.get(normalizeFolderPath(filePath));
    return cached ? { ...cached } : null;
  }

  getById(projectId: string): ProjectRecord | null {
    const filePath = this.pathById.get(projectId);
    if (!filePath) {
      return null;
    }
    return this.byPath.get(filePath) ?? null;
  }

  getTasksByProjectId(projectId: string): TaskRecord[] {
    const inlineTasks = this.tasksByProjectId.get(projectId) ?? [];
    const merged: TaskRecord[] = [...inlineTasks];
    const seenIds = new Set(inlineTasks.map((t) => t.id));
    for (const noteTask of this.noteTasksByPath.values()) {
      if (noteTask.projectId === projectId && !seenIds.has(noteTask.id)) {
        merged.push(noteTask);
        seenIds.add(noteTask.id);
      }
    }
    return merged;
  }

  getAllTasks(): TaskRecord[] {
    const all: TaskRecord[] = [];
    for (const tasks of this.tasksByProjectId.values()) {
      all.push(...tasks);
    }
    return all;
  }

  getMilestonesByProjectId(projectId: string): MilestoneRecord[] {
    return [...(this.milestonesByProjectId.get(projectId) ?? [])];
  }

  getAllMilestones(): MilestoneRecord[] {
    const all: MilestoneRecord[] = [];
    for (const milestones of this.milestonesByProjectId.values()) {
      all.push(...milestones);
    }
    return all;
  }

  getDecisionsByProjectId(projectId: string): DecisionRecord[] {
    return [...(this.decisionsByProjectId.get(projectId) ?? [])];
  }

  getAllDecisions(): DecisionRecord[] {
    const all: DecisionRecord[] = [];
    for (const list of this.decisionsByProjectId.values()) {
      all.push(...list);
    }
    return all;
  }

  getLabTestsByProjectId(projectId: string): LabTestRecord[] {
    return [...(this.labTestsByProjectId.get(projectId) ?? [])];
  }

  getAllLabTests(): LabTestRecord[] {
    const all: LabTestRecord[] = [];
    for (const list of this.labTestsByProjectId.values()) {
      all.push(...list);
    }
    return all;
  }

  getRisksByProjectId(projectId: string): RiskRecord[] {
    return [...(this.risksByProjectId.get(projectId) ?? [])];
  }

  getAllRisks(): RiskRecord[] {
    const all: RiskRecord[] = [];
    for (const list of this.risksByProjectId.values()) {
      all.push(...list);
    }
    return all;
  }

  getIssuesByProjectId(projectId: string): IssueRecord[] {
    return [...(this.issuesByProjectId.get(projectId) ?? [])];
  }

  getAllIssues(): IssueRecord[] {
    const all: IssueRecord[] = [];
    for (const list of this.issuesByProjectId.values()) {
      all.push(...list);
    }
    return all;
  }

  getChangeLogByProjectId(projectId: string): ChangeLogEntry[] {
    return [...(this.changeLogByProjectId.get(projectId) ?? [])];
  }

  getExternalLinksByProjectId(projectId: string): ExternalLinkRecord[] {
    return [...(this.linksByProjectId.get(projectId) ?? [])];
  }

  getAllExternalLinks(): ExternalLinkRecord[] {
    const all: ExternalLinkRecord[] = [];
    for (const list of this.linksByProjectId.values()) {
      all.push(...list);
    }
    return all;
  }

  getGalleryByProjectId(projectId: string): GalleryRecord[] {
    return [...(this.galleryByProjectId.get(projectId) ?? [])];
  }

  hasId(projectId: string): boolean {
    return this.pathById.has(projectId);
  }

  getDuplicateProjectIds(): Map<string, string[]> {
    const copy = new Map<string, string[]>();
    for (const [id, paths] of this.duplicateProjectIds) {
      copy.set(id, [...paths]);
    }
    return copy;
  }

  private removePathFromDuplicates(projectId: string, filePath: string): void {
    const dup = this.duplicateProjectIds.get(projectId);
    if (!dup) {
      return;
    }
    const remaining = dup.filter((p) => p !== filePath);
    if (remaining.length <= 1) {
      this.duplicateProjectIds.delete(projectId);
    } else {
      this.duplicateProjectIds.set(projectId, remaining);
    }
  }

  hasProjectWithNameInFolder(
    projectName: string,
    folderPath: string,
    excludeFilePath?: string,
  ): boolean {
    const normalizedName = projectName.trim().toLowerCase();
    const normalizedFolder = normalizeFolderPath(folderPath);
    const normalizedExclude = excludeFilePath
      ? normalizeFolderPath(excludeFilePath)
      : null;

    for (const project of this.byPath.values()) {
      if (normalizedExclude && project.filePath === normalizedExclude) {
        continue;
      }
      if (
        project.folderPath === normalizedFolder &&
        project.name.trim().toLowerCase() === normalizedName
      ) {
        return true;
      }
    }
    return false;
  }

  private async parseFileForIndex(
    file: TFile,
    overrideFrontmatter?: Record<string, unknown> | null,
    overrideContent?: string,
    reverseLinksMap?: ReadonlyMap<string, readonly string[]>,
  ): Promise<{
    normalizedPath: string;
    frontmatter: Record<string, unknown>;
    record: ProjectRecord;
    tasks: TaskRecord[];
    milestones: MilestoneRecord[];
    decisions: DecisionRecord[];
    labTests: LabTestRecord[];
    risks: RiskRecord[];
    issues: IssueRecord[];
    changeLog: ChangeLogEntry[];
    externalLinks: ExternalLinkRecord[];
    gallery: GalleryRecord[];
  } | null> {
    const settings = this.getSettings();
    const normalizedPath = normalizeFolderPath(file.path);

    if (
      !isPathInScope(
        normalizedPath,
        settings.managedFolders,
        settings.excludedFolders,
      )
    ) {
      return null;
    }

    const liveFrontmatter =
      overrideFrontmatter !== undefined
        ? overrideFrontmatter
        : this.repository.readFrontmatter(file);

    const frontmatter =
      liveFrontmatter ??
      (overrideContent !== undefined
        ? (this.frontmatterByPath.get(normalizedPath) ?? null)
        : null);

    if (!frontmatter) {
      return null;
    }

    const quickRecord = parseProjectFromFrontmatter(
      normalizedPath,
      file.basename,
      frontmatter,
      settings,
    );
    if (!quickRecord) {
      return null;
    }

    const content =
      overrideContent !== undefined
        ? overrideContent
        : await this.repository.readContent(file);

    const tasks = parseTasksFromMarkdown(
      quickRecord.id,
      content,
      settings.defaultPriority,
    );
    const milestones = parseMilestonesFromMarkdown(quickRecord.id, content);
    const decisions = parseDecisionsFromMarkdown(quickRecord.id, content);
    const labTests = parseLabTestsFromMarkdown(quickRecord.id, content);
    const risks = parseRisksFromMarkdown(quickRecord.id, content);
    const issues = parseIssuesFromMarkdown(quickRecord.id, content);
    const changeLog = parseChangeLogFromMarkdown(quickRecord.id, content);
    const externalLinks = parseExternalLinksFromMarkdown(
      quickRecord.id,
      content,
    );
    const gallery = parseGalleryFromMarkdown(quickRecord.id, content);

    const activeTasks = tasks.filter((t) => t.status !== "cancelled");
    const completedTasks = activeTasks.filter(
      (t) => t.status === "done",
    ).length;
    const taskSummary = {
      total: activeTasks.length,
      completed: completedTasks,
      open: activeTasks.length - completedTasks,
    };

    const achievedMilestones = milestones.filter(
      (m) => m.status === "achieved",
    ).length;
    const upcomingMilestones = milestones.filter(
      (m) => m.status === "planned" || m.status === "in-progress",
    ).length;
    const milestoneSummary = {
      total: milestones.length,
      achieved: achievedMilestones,
      upcoming: upcomingMilestones,
    };

    const relatedNotePaths = this.repository.getRelatedNotePaths(
      file,
      reverseLinksMap,
    );

    const record = parseProjectFromFrontmatter(
      normalizedPath,
      file.basename,
      frontmatter,
      settings,
      {
        modifiedAt: file.stat?.mtime ?? 0,
        taskSummary,
        milestoneSummary,
        relatedNotePaths,
      },
    );

    if (!record) {
      return null;
    }

    return {
      normalizedPath,
      frontmatter: { ...frontmatter },
      record,
      tasks,
      milestones,
      decisions,
      labTests,
      risks,
      issues,
      changeLog,
      externalLinks,
      gallery,
    };
  }

  private async indexFileInternal(
    file: TFile,
    overrideFrontmatter?: Record<string, unknown> | null,
    overrideContent?: string,
  ): Promise<ProjectRecord | null> {
    const normalizedPath = normalizeFolderPath(file.path);

    const previous = this.byPath.get(normalizedPath);
    if (previous) {
      if (this.pathById.get(previous.id) === normalizedPath) {
        this.pathById.delete(previous.id);
        this.tasksByProjectId.delete(previous.id);
        this.milestonesByProjectId.delete(previous.id);
        this.decisionsByProjectId.delete(previous.id);
        this.labTestsByProjectId.delete(previous.id);
        this.risksByProjectId.delete(previous.id);
        this.issuesByProjectId.delete(previous.id);
        this.changeLogByProjectId.delete(previous.id);
        this.linksByProjectId.delete(previous.id);
        this.galleryByProjectId.delete(previous.id);
      }
      this.removePathFromDuplicates(previous.id, normalizedPath);
    }

    const parsed = await this.parseFileForIndex(
      file,
      overrideFrontmatter,
      overrideContent,
    );
    if (!parsed) {
      this.byPath.delete(normalizedPath);
      this.frontmatterByPath.delete(normalizedPath);
      return null;
    }

    this.frontmatterByPath.set(normalizedPath, parsed.frontmatter);
    this.byPath.set(normalizedPath, parsed.record);

    const existingOwnerPath = this.pathById.get(parsed.record.id);
    if (existingOwnerPath && existingOwnerPath !== normalizedPath) {
      const dupList = this.duplicateProjectIds.get(parsed.record.id) ?? [
        existingOwnerPath,
      ];
      if (!dupList.includes(normalizedPath)) {
        dupList.push(normalizedPath);
      }
      this.duplicateProjectIds.set(parsed.record.id, dupList);
    } else {
      this.pathById.set(parsed.record.id, normalizedPath);
      this.tasksByProjectId.set(parsed.record.id, parsed.tasks);
      this.milestonesByProjectId.set(parsed.record.id, parsed.milestones);
      this.decisionsByProjectId.set(parsed.record.id, parsed.decisions);
      this.labTestsByProjectId.set(parsed.record.id, parsed.labTests);
      this.risksByProjectId.set(parsed.record.id, parsed.risks);
      this.issuesByProjectId.set(parsed.record.id, parsed.issues);
      this.changeLogByProjectId.set(parsed.record.id, parsed.changeLog);
      this.linksByProjectId.set(parsed.record.id, parsed.externalLinks);
      this.galleryByProjectId.set(parsed.record.id, parsed.gallery);
    }
    return parsed.record;
  }
}
