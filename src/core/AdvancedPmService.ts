import type {
  ChangeLogEntry,
  CreateChangeLogInput,
  CreateIssueInput,
  CreateRiskInput,
  IssueRecord,
  ProjectForgeSettings,
  ProjectReportType,
  RiskRecord,
  UpdateIssueInput,
  UpdateRiskInput,
} from "../models/types";
import type { FrontmatterRepository } from "../storage/FrontmatterRepository";
import type { MarkdownRepository } from "../storage/MarkdownRepository";
import { formatLocalDateToIso, isValidIsoDate } from "../utils/dates";
import {
  generateChangeLogId,
  generateIssueId,
  generateRiskId,
  isValidForgeId,
} from "../utils/identifiers";
import { isValidYamlKey, normalizeFolderPath } from "../utils/validation";
import {
  captureTaskBaselinesInMarkdown,
  deleteChangeLogFromMarkdown,
  deleteIssueFromMarkdown,
  deleteRiskFromMarkdown,
  upsertChangeLogInMarkdown,
  upsertIssueInMarkdown,
  upsertRiskInMarkdown,
} from "./AdvancedPmParser";
import type { ProjectIndexer } from "./ProjectIndexer";
import { sanitizeFileName } from "./ProjectParser";
import {
  generateMilestoneReport,
  generateOverdueTaskReport,
  generateProjectCompletionReport,
  generateProjectStatusReport,
  generateRiskSummaryReport,
} from "./ReportGenerator";

/**
 * Application service for Phase 7 Advanced Project Management:
 * Risk Register CRUD, Issue Tracking CRUD, Change Log CRUD, Baseline capture,
 * Custom YAML fields management, and Markdown report generation & export.
 */
export class AdvancedPmService {
  private readonly frontmatterRepo: FrontmatterRepository;
  private readonly markdownRepo: MarkdownRepository;
  private readonly indexer: ProjectIndexer;
  private readonly getSettings: () => ProjectForgeSettings;

  constructor(
    frontmatterRepo: FrontmatterRepository,
    markdownRepo: MarkdownRepository,
    indexer: ProjectIndexer,
    getSettings: () => ProjectForgeSettings,
  ) {
    this.frontmatterRepo = frontmatterRepo;
    this.markdownRepo = markdownRepo;
    this.indexer = indexer;
    this.getSettings = getSettings;
  }

  // --------------------------------------------------------------------------
  // Queries
  // --------------------------------------------------------------------------

  getRisksForProject(projectId: string): RiskRecord[] {
    return this.indexer.getRisksByProjectId(projectId);
  }

  getRisksByProject(projectId: string): RiskRecord[] {
    return this.getRisksForProject(projectId);
  }

  getAllRisks(): RiskRecord[] {
    return this.indexer.getAllRisks();
  }

  getIssuesForProject(projectId: string): IssueRecord[] {
    return this.indexer.getIssuesByProjectId(projectId);
  }

  getAllIssues(): IssueRecord[] {
    return this.indexer.getAllIssues();
  }

  getChangeLogForProject(projectId: string): ChangeLogEntry[] {
    return this.indexer.getChangeLogByProjectId(projectId);
  }

  // --------------------------------------------------------------------------
  // Risk Register CRUD
  // --------------------------------------------------------------------------

  async createRisk(
    projectId: string,
    input: CreateRiskInput,
  ): Promise<RiskRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const description = input.description.trim();
    if (!description) {
      throw new Error("Risk description is required.");
    }

    const existing = this.indexer.getRisksByProjectId(project.id);
    const id = this.generateUniqueId(
      existing.map((r) => r.id),
      generateRiskId,
    );

    const record: Omit<RiskRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      description,
      probability: input.probability ?? "medium",
      impact: input.impact ?? "medium",
      mitigation: input.mitigation?.trim() ?? "",
      owner: input.owner?.trim() ?? "",
      status: input.status ?? "open",
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertRiskInMarkdown(content, record),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getRisksByProjectId(project.id)
      .find((r) => r.id === id);
    if (!indexed) {
      throw new Error("Risk was written to Markdown but could not be indexed.");
    }
    return indexed;
  }

  async updateRisk(
    projectId: string,
    riskId: string,
    updates: UpdateRiskInput,
  ): Promise<RiskRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getRisksByProjectId(project.id);
    const existing = existingList.find((r) => r.id === riskId);
    if (!existing) {
      throw new Error(`Risk "${riskId}" not found.`);
    }

    const description =
      updates.description !== undefined
        ? updates.description.trim()
        : existing.description;
    if (!description) {
      throw new Error("Risk description cannot be empty.");
    }

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueId(
          existingList.map((r) => r.id),
          generateRiskId,
        );

    const next: Omit<RiskRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      description,
      probability: updates.probability ?? existing.probability,
      impact: updates.impact ?? existing.impact,
      mitigation:
        updates.mitigation !== undefined
          ? updates.mitigation.trim()
          : existing.mitigation,
      owner:
        updates.owner !== undefined ? updates.owner.trim() : existing.owner,
      status: updates.status ?? existing.status,
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertRiskInMarkdown(content, next, existing.lineIndex),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getRisksByProjectId(project.id)
      .find((r) => r.id === persistentId);
    if (!indexed) {
      throw new Error("Risk was updated in Markdown but could not be indexed.");
    }
    return indexed;
  }

  async deleteRisk(projectId: string, riskId: string): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getRisksByProjectId(project.id)
      .find((r) => r.id === riskId);
    if (!existing) return false;

    let deleted = false;
    const updated = await this.markdownRepo.processMarkdown(file, (content) => {
      const res = deleteRiskFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      deleted = res.deleted;
      return res.content;
    });
    if (deleted) {
      await this.indexer.indexFileContent(file, updated);
    }
    return deleted;
  }

  // --------------------------------------------------------------------------
  // Issue Tracking CRUD
  // --------------------------------------------------------------------------

  async createIssue(
    projectId: string,
    input: CreateIssueInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<IssueRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const title = input.title.trim();
    if (!title) {
      throw new Error("Issue title is required.");
    }

    const existing = this.indexer.getIssuesByProjectId(project.id);
    const id = this.generateUniqueId(
      existing.map((i) => i.id),
      generateIssueId,
    );
    const status = input.status ?? "open";
    const reportedDate =
      input.reportedDate && isValidIsoDate(input.reportedDate)
        ? input.reportedDate.trim()
        : todayIso;
    const resolvedDate =
      status === "resolved" || status === "closed"
        ? input.resolvedDate && isValidIsoDate(input.resolvedDate)
          ? input.resolvedDate.trim()
          : todayIso
        : null;

    const record: Omit<IssueRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      title,
      description: input.description?.trim() ?? "",
      severity: input.severity ?? "medium",
      status,
      owner: input.owner?.trim() ?? "",
      reportedDate,
      resolvedDate,
      relatedTasks: (input.relatedTasks ?? []).filter((t) =>
        isValidForgeId(t.trim(), "pft"),
      ),
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertIssueInMarkdown(content, record),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getIssuesByProjectId(project.id)
      .find((i) => i.id === id);
    if (!indexed) {
      throw new Error(
        "Issue was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async updateIssue(
    projectId: string,
    issueId: string,
    updates: UpdateIssueInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<IssueRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getIssuesByProjectId(project.id);
    const existing = existingList.find((i) => i.id === issueId);
    if (!existing) {
      throw new Error(`Issue "${issueId}" not found.`);
    }

    const title =
      updates.title !== undefined ? updates.title.trim() : existing.title;
    if (!title) {
      throw new Error("Issue title cannot be empty.");
    }

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueId(
          existingList.map((i) => i.id),
          generateIssueId,
        );

    const nextStatus = updates.status ?? existing.status;
    let resolvedDate = existing.resolvedDate;
    if (updates.resolvedDate !== undefined) {
      resolvedDate =
        updates.resolvedDate && isValidIsoDate(updates.resolvedDate)
          ? updates.resolvedDate.trim()
          : null;
    } else if (
      (nextStatus === "resolved" || nextStatus === "closed") &&
      existing.status !== "resolved" &&
      existing.status !== "closed"
    ) {
      resolvedDate = todayIso;
    } else if (nextStatus === "open" || nextStatus === "investigating") {
      resolvedDate = null;
    }

    const next: Omit<IssueRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      title,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existing.description,
      severity: updates.severity ?? existing.severity,
      status: nextStatus,
      owner:
        updates.owner !== undefined ? updates.owner.trim() : existing.owner,
      reportedDate:
        updates.reportedDate !== undefined
          ? updates.reportedDate && isValidIsoDate(updates.reportedDate)
            ? updates.reportedDate.trim()
            : null
          : existing.reportedDate,
      resolvedDate,
      relatedTasks:
        updates.relatedTasks !== undefined
          ? updates.relatedTasks.filter((t) => isValidForgeId(t.trim(), "pft"))
          : existing.relatedTasks,
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertIssueInMarkdown(content, next, existing.lineIndex),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getIssuesByProjectId(project.id)
      .find((i) => i.id === persistentId);
    if (!indexed) {
      throw new Error(
        "Issue was updated in Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async deleteIssue(projectId: string, issueId: string): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getIssuesByProjectId(project.id)
      .find((i) => i.id === issueId);
    if (!existing) return false;

    let deleted = false;
    const updated = await this.markdownRepo.processMarkdown(file, (content) => {
      const res = deleteIssueFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      deleted = res.deleted;
      return res.content;
    });
    if (deleted) {
      await this.indexer.indexFileContent(file, updated);
    }
    return deleted;
  }

  // --------------------------------------------------------------------------
  // Change Log CRUD
  // --------------------------------------------------------------------------

  async addChangeLogEntry(
    projectId: string,
    input: CreateChangeLogInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<ChangeLogEntry> {
    const { project, file } = this.requireProjectFile(projectId);
    const summary = input.summary.trim();
    if (!summary) {
      throw new Error("Change log summary is required.");
    }

    const existing = this.indexer.getChangeLogByProjectId(project.id);
    const id = this.generateUniqueId(
      existing.map((c) => c.id),
      generateChangeLogId,
    );
    const date =
      input.date && isValidIsoDate(input.date) ? input.date.trim() : todayIso;

    const record: Omit<ChangeLogEntry, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      date,
      category: input.category ?? "other",
      summary,
      impact: input.impact?.trim() ?? "",
      author: input.author?.trim() ?? "",
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertChangeLogInMarkdown(content, record),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getChangeLogByProjectId(project.id)
      .find((c) => c.id === id);
    if (!indexed) {
      throw new Error("Change log entry was written but could not be indexed.");
    }
    return indexed;
  }

  async deleteChangeLogEntry(
    projectId: string,
    entryId: string,
  ): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getChangeLogByProjectId(project.id)
      .find((c) => c.id === entryId);
    if (!existing) return false;

    let deleted = false;
    const updated = await this.markdownRepo.processMarkdown(file, (content) => {
      const res = deleteChangeLogFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      deleted = res.deleted;
      return res.content;
    });
    if (deleted) {
      await this.indexer.indexFileContent(file, updated);
    }
    return deleted;
  }

  // --------------------------------------------------------------------------
  // Baseline Snapshot Capture
  // --------------------------------------------------------------------------

  /**
   * Captures current start/due dates of all scheduled tasks as baseline dates
   * (`[bstart:: ...]`, `[bdue:: ...]`) and records a Change Log entry.
   */
  async captureProjectBaseline(
    projectId: string,
    label?: string,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<number> {
    const { project, file } = this.requireProjectFile(projectId);
    const defaultPriority = this.getSettings().defaultPriority;
    let capturedCount = 0;

    const updated = await this.markdownRepo.processMarkdown(file, (content) => {
      const res = captureTaskBaselinesInMarkdown(
        project.id,
        content,
        defaultPriority,
      );
      capturedCount = res.capturedCount;
      if (capturedCount === 0) {
        return content;
      }

      const logId = generateChangeLogId();
      const summary = label?.trim()
        ? `Captured baseline: ${label.trim()}`
        : `Captured schedule baseline (${capturedCount} task${capturedCount === 1 ? "" : "s"})`;
      return upsertChangeLogInMarkdown(res.content, {
        id: logId,
        projectId: project.id,
        date: todayIso,
        category: "baseline",
        summary,
        impact: `${capturedCount} scheduled task(s) baselined`,
        author: project.owner || "",
      });
    });

    if (capturedCount > 0) {
      await this.indexer.indexFileContent(file, updated);
    }
    return capturedCount;
  }

  // --------------------------------------------------------------------------
  // Custom YAML Fields Management (Non-Destructive)
  // --------------------------------------------------------------------------

  async setCustomField(
    projectId: string,
    rawKey: string,
    value: string,
  ): Promise<void> {
    const { file } = this.requireProjectFile(projectId);
    const key = rawKey.trim();
    if (!isValidYamlKey(key)) {
      throw new Error(
        `Invalid YAML key "${rawKey}". Use letters, numbers, underscores, or hyphens starting with a letter or underscore.`,
      );
    }

    const reserved = new Set<string>(
      Object.values(this.getSettings().propertyMapping),
    );
    if (reserved.has(key)) {
      throw new Error(
        `"${key}" is mapped to a core Project Forge property. Edit it via Edit project instead.`,
      );
    }

    const coerced = coerceCustomFieldValue(value);
    await this.frontmatterRepo.updateFrontmatter(file, { [key]: coerced }, []);

    const currentFm = {
      ...(this.indexer.getCachedFrontmatter(file.path) ?? {}),
      ...(this.frontmatterRepo.readFrontmatter(file) ?? {}),
    };
    currentFm[key] = coerced;
    await this.indexer.indexFile(file, currentFm);
  }

  async deleteCustomField(projectId: string, rawKey: string): Promise<void> {
    const { file } = this.requireProjectFile(projectId);
    const key = rawKey.trim();
    const reserved = new Set<string>(
      Object.values(this.getSettings().propertyMapping),
    );
    if (reserved.has(key)) {
      throw new Error(`Cannot delete core Project Forge property "${key}".`);
    }

    await this.frontmatterRepo.updateFrontmatter(file, {}, [key]);
    const currentFm = {
      ...(this.indexer.getCachedFrontmatter(file.path) ?? {}),
      ...(this.frontmatterRepo.readFrontmatter(file) ?? {}),
    };
    delete currentFm[key];
    await this.indexer.indexFile(file, currentFm);
  }

  // --------------------------------------------------------------------------
  // Markdown Report Generation & Export
  // --------------------------------------------------------------------------

  generateReportMarkdown(
    reportType: ProjectReportType,
    scope: { projectId?: string } = {},
    todayIso: string = formatLocalDateToIso(new Date()),
  ): { title: string; markdown: string } {
    const allProjects = this.indexer.getAllProjects();
    const project = scope.projectId
      ? this.indexer.getById(scope.projectId)
      : null;

    if (reportType === "status" || reportType === "completion") {
      if (!project) {
        throw new Error("Select a project to generate this report.");
      }
      const bundle = {
        project,
        tasks: this.indexer.getTasksByProjectId(project.id),
        milestones: this.indexer.getMilestonesByProjectId(project.id),
        risks: this.indexer.getRisksByProjectId(project.id),
        issues: this.indexer.getIssuesByProjectId(project.id),
        decisions: this.indexer.getDecisionsByProjectId(project.id),
        changeLog: this.indexer.getChangeLogByProjectId(project.id),
      };
      if (reportType === "status") {
        return {
          title: `${project.name} - Status Report ${todayIso}`,
          markdown: generateProjectStatusReport(bundle, todayIso),
        };
      }
      return {
        title: `${project.name} - Completion Summary ${todayIso}`,
        markdown: generateProjectCompletionReport(bundle, todayIso),
      };
    }

    const projects = project ? [project] : allProjects;
    const scopeLabel = project ? project.name : "Portfolio";

    if (reportType === "milestones") {
      const milestones = project
        ? this.indexer.getMilestonesByProjectId(project.id)
        : this.indexer.getAllMilestones();
      return {
        title: `${scopeLabel} - Milestone Report ${todayIso}`,
        markdown: generateMilestoneReport(
          projects,
          milestones,
          `Milestone Report: ${scopeLabel}`,
          todayIso,
        ),
      };
    }

    if (reportType === "overdue") {
      const tasks = project
        ? this.indexer.getTasksByProjectId(project.id)
        : this.indexer.getAllTasks();
      return {
        title: `${scopeLabel} - Overdue Tasks ${todayIso}`,
        markdown: generateOverdueTaskReport(
          projects,
          tasks,
          `Overdue Task Report: ${scopeLabel}`,
          todayIso,
        ),
      };
    }

    const risks = project
      ? this.indexer.getRisksByProjectId(project.id)
      : this.indexer.getAllRisks();
    return {
      title: `${scopeLabel} - Risk Summary ${todayIso}`,
      markdown: generateRiskSummaryReport(
        projects,
        risks,
        `Risk Summary Report: ${scopeLabel}`,
        todayIso,
      ),
    };
  }

  /**
   * Exports a generated report as a clean Markdown note in the vault and opens it.
   */
  async exportReportToVault(
    reportType: ProjectReportType,
    options: {
      projectId?: string;
      folderPath?: string;
      openAfterExport?: boolean;
    } = {},
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<string> {
    const { title, markdown } = this.generateReportMarkdown(
      reportType,
      { projectId: options.projectId },
      todayIso,
    );
    const project = options.projectId
      ? this.indexer.getById(options.projectId)
      : null;
    const folder = normalizeFolderPath(
      options.folderPath ??
        project?.folderPath ??
        this.getSettings().defaultProjectFolder,
    );
    const fileName = sanitizeFileName(title);
    const createdFile = await this.frontmatterRepo.createProjectNote(
      folder,
      fileName,
      markdown,
    );
    if (options.openAfterExport !== false) {
      await this.frontmatterRepo.openFile(createdFile.path);
    }
    return createdFile.path;
  }

  // --------------------------------------------------------------------------
  // Internals
  // --------------------------------------------------------------------------

  private requireProjectFile(projectId: string) {
    const project = this.indexer.getById(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }
    const file = this.markdownRepo.getFileByPath(project.filePath);
    if (!file) {
      throw new Error(
        `Project Markdown file "${project.filePath}" no longer exists.`,
      );
    }
    return { project, file };
  }

  private generateUniqueId(
    existingIds: readonly string[],
    generator: () => string,
  ): string {
    const used = new Set(existingIds);
    for (let i = 0; i < 20; i++) {
      const candidate = generator();
      if (!used.has(candidate)) return candidate;
    }
    return generator();
  }
}

function coerceCustomFieldValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}
