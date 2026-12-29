import type { TFile } from "obsidian";
import { parseExternalLinksFromMarkdown } from "../integrations/ExternalLinkParser";
import type {
  ChangeLogEntry,
  DecisionRecord,
  ExternalLinkRecord,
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
import {
  parseDecisionsFromMarkdown,
  parseLabTestsFromMarkdown,
} from "./KnowledgeParser";
import { isPathInScope, parseProjectFromFrontmatter } from "./ProjectParser";
import {
  parseMilestonesFromMarkdown,
  parseTasksFromMarkdown,
} from "./TaskMilestoneParser";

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
    this.byPath.clear();
    this.pathById.clear();
    this.frontmatterByPath.clear();
    this.tasksByProjectId.clear();
    this.milestonesByProjectId.clear();
    this.decisionsByProjectId.clear();
    this.labTestsByProjectId.clear();
    this.risksByProjectId.clear();
    this.issuesByProjectId.clear();
    this.changeLogByProjectId.clear();
    this.linksByProjectId.clear();

    const files = this.repository.getMarkdownFiles();
    for (const file of files) {
      await this.indexFileInternal(file);
    }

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
    if (!existing) {
      return false;
    }

    this.byPath.delete(normalizedPath);
    if (this.pathById.get(existing.id) === normalizedPath) {
      this.pathById.delete(existing.id);
    }
    this.tasksByProjectId.delete(existing.id);
    this.milestonesByProjectId.delete(existing.id);
    this.decisionsByProjectId.delete(existing.id);
    this.labTestsByProjectId.delete(existing.id);
    this.risksByProjectId.delete(existing.id);
    this.issuesByProjectId.delete(existing.id);
    this.changeLogByProjectId.delete(existing.id);
    this.linksByProjectId.delete(existing.id);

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
      }
      this.tasksByProjectId.delete(existing.id);
      this.milestonesByProjectId.delete(existing.id);
      this.decisionsByProjectId.delete(existing.id);
      this.labTestsByProjectId.delete(existing.id);
      this.risksByProjectId.delete(existing.id);
      this.issuesByProjectId.delete(existing.id);
      this.changeLogByProjectId.delete(existing.id);
      this.linksByProjectId.delete(existing.id);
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
    return [...(this.tasksByProjectId.get(projectId) ?? [])];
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

  hasId(projectId: string): boolean {
    return this.pathById.has(projectId);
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

  private async indexFileInternal(
    file: TFile,
    overrideFrontmatter?: Record<string, unknown> | null,
    overrideContent?: string,
  ): Promise<ProjectRecord | null> {
    const settings = this.getSettings();
    const normalizedPath = normalizeFolderPath(file.path);

    const previous = this.byPath.get(normalizedPath);
    if (previous) {
      if (this.pathById.get(previous.id) === normalizedPath) {
        this.pathById.delete(previous.id);
      }
      this.tasksByProjectId.delete(previous.id);
      this.milestonesByProjectId.delete(previous.id);
      this.decisionsByProjectId.delete(previous.id);
      this.labTestsByProjectId.delete(previous.id);
      this.risksByProjectId.delete(previous.id);
      this.issuesByProjectId.delete(previous.id);
      this.changeLogByProjectId.delete(previous.id);
      this.linksByProjectId.delete(previous.id);
    }

    if (
      !isPathInScope(
        normalizedPath,
        settings.managedFolders,
        settings.excludedFolders,
      )
    ) {
      this.byPath.delete(normalizedPath);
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
      this.byPath.delete(normalizedPath);
      this.frontmatterByPath.delete(normalizedPath);
      return null;
    }

    this.frontmatterByPath.set(normalizedPath, { ...frontmatter });

    const quickRecord = parseProjectFromFrontmatter(
      normalizedPath,
      file.basename,
      frontmatter,
      settings,
    );
    if (!quickRecord) {
      this.byPath.delete(normalizedPath);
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
    const milestoneSummary = {
      total: milestones.length,
      achieved: achievedMilestones,
      upcoming: milestones.length - achievedMilestones,
    };

    const relatedNotePaths = this.repository.getRelatedNotePaths(file);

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
      this.byPath.delete(normalizedPath);
      return null;
    }

    this.byPath.set(normalizedPath, record);
    this.pathById.set(record.id, normalizedPath);
    this.tasksByProjectId.set(record.id, tasks);
    this.milestonesByProjectId.set(record.id, milestones);
    this.decisionsByProjectId.set(record.id, decisions);
    this.labTestsByProjectId.set(record.id, labTests);
    this.risksByProjectId.set(record.id, risks);
    this.issuesByProjectId.set(record.id, issues);
    this.changeLogByProjectId.set(record.id, changeLog);
    this.linksByProjectId.set(record.id, externalLinks);
    return record;
  }
}
