import type { TFile } from "obsidian";
import type { KnowledgeService } from "../core/KnowledgeService";
import type { ProjectIndexer } from "../core/ProjectIndexer";
import { coerceFrontmatterTags, sanitizeFileName } from "../core/ProjectParser";
import type { TaskService } from "../core/TaskService";
import type {
  AutomatedStatusSummary,
  KnowledgeAutomationFeatures,
  MeetingActionItemSuggestion,
  ProjectForgeSettings,
  RelationshipSuggestion,
  TaskRecord,
  TaskSuggestion,
} from "../models/types";
import type { FrontmatterRepository } from "../storage/FrontmatterRepository";
import { formatLocalDateToIso } from "../utils/dates";
import { normalizeFolderPath } from "../utils/validation";
import {
  extractMeetingActionItems,
  generateAutomatedStatusSummary,
  generateTaskSuggestions,
  suggestNoteRelationships,
  type CandidateVaultNoteInput,
  type LinkedNoteCheckboxInput,
  type MeetingNoteContentInput,
} from "./KnowledgeAutomationEngine";

/**
 * Strictly optional, opt-in, 100% local Knowledge Automation service (Phase 9).
 *
 * When `settings.knowledgeAutomationEnabled` is `false`, every read method
 * returns an empty result and every write helper throws an explicit opt-in
 * error — guaranteeing zero overhead and zero dependency for core offline
 * project management.
 */
export class KnowledgeAutomationService {
  private readonly fmRepo: FrontmatterRepository;
  private readonly indexer: ProjectIndexer;
  private readonly knowledgeService: KnowledgeService;
  private readonly taskService: TaskService;
  private readonly getSettings: () => ProjectForgeSettings;

  constructor(
    fmRepo: FrontmatterRepository,
    indexer: ProjectIndexer,
    knowledgeService: KnowledgeService,
    taskService: TaskService,
    getSettings: () => ProjectForgeSettings,
  ) {
    this.fmRepo = fmRepo;
    this.indexer = indexer;
    this.knowledgeService = knowledgeService;
    this.taskService = taskService;
    this.getSettings = getSettings;
  }

  isEnabled(): boolean {
    return this.getSettings().knowledgeAutomationEnabled === true;
  }

  isFeatureEnabled(feature: keyof KnowledgeAutomationFeatures): boolean {
    const settings = this.getSettings();
    return (
      settings.knowledgeAutomationEnabled === true &&
      settings.automationFeatures[feature] === true
    );
  }

  async getMeetingActionItems(
    projectId: string,
  ): Promise<MeetingActionItemSuggestion[]> {
    if (!this.isFeatureEnabled("meetingActionExtraction")) return [];
    const project = this.indexer.getById(projectId);
    if (!project) return [];

    const relatedNotes = await this.knowledgeService.getRelatedNotes(projectId);
    const meetingInputs: MeetingNoteContentInput[] = [];

    for (const note of relatedNotes) {
      if (note.category !== "meeting") continue;
      const file = this.fmRepo.getFileByPath(note.filePath);
      if (!file) continue;
      const content = await this.fmRepo.readContent(file);
      meetingInputs.push({
        filePath: note.filePath,
        basename: note.basename,
        meetingDate: note.meetingSummary?.meetingDate ?? note.noteDate,
        content,
      });
    }

    const existingTasks = this.indexer.getTasksByProjectId(projectId);
    return extractMeetingActionItems(projectId, meetingInputs, existingTasks);
  }

  async importMeetingActionAsTask(
    suggestion: MeetingActionItemSuggestion,
  ): Promise<TaskRecord> {
    this.requireEnabled("meetingActionExtraction");
    const linkTarget = suggestion.sourceFilePath.replace(/\.md$/i, "");
    return this.taskService.createTask(suggestion.projectId, {
      title: suggestion.title,
      status: "todo",
      category: suggestion.suggestedCategory,
      owner: suggestion.suggestedOwner || undefined,
      dueDate: suggestion.suggestedDueDate,
      relatedNotes: [linkTarget],
    });
  }

  async getTaskSuggestions(
    projectId: string,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TaskSuggestion[]> {
    if (!this.isFeatureEnabled("taskSuggestions")) return [];
    const project = this.indexer.getById(projectId);
    if (!project) return [];

    const relatedNotes = await this.knowledgeService.getRelatedNotes(projectId);
    const linkedNotes: LinkedNoteCheckboxInput[] = [];
    for (const note of relatedNotes) {
      if (note.category === "meeting") continue;
      const file = this.fmRepo.getFileByPath(note.filePath);
      if (!file) continue;
      const content = await this.fmRepo.readContent(file);
      linkedNotes.push({
        filePath: note.filePath,
        basename: note.basename,
        category: note.category,
        content,
      });
    }

    return generateTaskSuggestions({
      project,
      tasks: this.indexer.getTasksByProjectId(projectId),
      milestones: this.indexer.getMilestonesByProjectId(projectId),
      risks: this.indexer.getRisksByProjectId(projectId),
      issues: this.indexer.getIssuesByProjectId(projectId),
      labTests: this.indexer.getLabTestsByProjectId(projectId),
      linkedNotes,
      todayIso,
    });
  }

  async acceptTaskSuggestion(suggestion: TaskSuggestion): Promise<TaskRecord> {
    this.requireEnabled("taskSuggestions");
    const relatedNotes = suggestion.sourceFilePath
      ? [suggestion.sourceFilePath.replace(/\.md$/i, "")]
      : [];
    return this.taskService.createTask(suggestion.projectId, {
      title: suggestion.title,
      status: "todo",
      priority: suggestion.suggestedPriority,
      category: suggestion.suggestedCategory,
      dueDate: suggestion.suggestedDueDate,
      owner: suggestion.suggestedOwner || undefined,
      relatedNotes,
    });
  }

  generateStatusSummary(
    projectId: string,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): AutomatedStatusSummary | null {
    if (!this.isFeatureEnabled("statusSummaries")) return null;
    const project = this.indexer.getById(projectId);
    if (!project) return null;

    const settings = this.getSettings();
    return generateAutomatedStatusSummary({
      project,
      tasks: this.indexer.getTasksByProjectId(projectId),
      milestones: this.indexer.getMilestonesByProjectId(projectId),
      decisions: this.indexer.getDecisionsByProjectId(projectId),
      risks: this.indexer.getRisksByProjectId(projectId),
      issues: this.indexer.getIssuesByProjectId(projectId),
      labTests: this.indexer.getLabTestsByProjectId(projectId),
      windowDays: settings.automationSummaryWindowDays,
      todayIso,
    });
  }

  /**
   * Saves a generated status summary as a standalone Markdown note inside
   * `<projectFolder>/documentation/` and links it to the project.
   */
  async saveStatusSummaryNote(summary: AutomatedStatusSummary): Promise<TFile> {
    this.requireEnabled("statusSummaries");
    const project = this.indexer.getById(summary.projectId);
    if (!project) {
      throw new Error(`Project "${summary.projectId}" not found.`);
    }

    const folderPath = normalizeFolderPath(
      [project.folderPath, "documentation"]
        .filter((s) => s.length > 0)
        .join("/"),
    );

    const baseName = sanitizeFileName(
      `${summary.generatedAt} - Status Summary`,
    );
    let candidateName = baseName;
    let counter = 1;
    while (
      this.fmRepo.fileExists(
        folderPath.length > 0
          ? `${folderPath}/${candidateName}.md`
          : `${candidateName}.md`,
      )
    ) {
      candidateName = `${baseName}-${counter}`;
      counter += 1;
    }

    const frontmatter = [
      "---",
      `project_id: ${project.id}`,
      `date: ${summary.generatedAt}`,
      "tags:",
      "  - status-summary",
      "  - documentation",
      "---",
      "",
    ].join("\n");

    const file = await this.fmRepo.createProjectNote(
      folderPath,
      candidateName,
      `${frontmatter}${summary.markdown}`,
    );
    await this.knowledgeService.linkNoteToProject(
      project.id,
      file.path,
      "documentation",
      false,
    );
    return file;
  }

  async getRelationshipSuggestions(
    projectId: string,
  ): Promise<RelationshipSuggestion[]> {
    if (!this.isFeatureEnabled("relationshipSuggestions")) return [];
    const project = this.indexer.getById(projectId);
    if (!project) return [];

    const existing = await this.knowledgeService.getRelatedNotes(projectId);
    const alreadyLinkedPaths = new Set<string>(existing.map((n) => n.filePath));
    const projectTasks = this.indexer.getTasksByProjectId(projectId);

    const projectTokens = project.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    const projectTags = new Set(project.tags.map((t) => t.toLowerCase()));
    const reverseLinks = this.fmRepo.buildReverseLinksMap();

    // Metadata-first pre-filter avoids reading every note in large vaults
    const MAX_CONTENT_READS = 80;
    let contentReads = 0;

    const candidates: CandidateVaultNoteInput[] = [];
    for (const file of this.fmRepo.getMarkdownFiles()) {
      if (file.path === project.filePath || alreadyLinkedPaths.has(file.path)) {
        continue;
      }
      if (this.indexer.getByPath(file.path) !== null) {
        continue;
      }

      const fm = this.fmRepo.readFrontmatter(file);
      const tags = coerceFrontmatterTags(fm?.tags);
      const pathLower = file.path.toLowerCase();
      const baseLower = file.basename.toLowerCase();

      const sameFolder =
        project.folderPath.length > 0 &&
        pathLower.startsWith(`${project.folderPath.toLowerCase()}/`);
      const sharedTag = tags.some((t) => projectTags.has(t.toLowerCase()));
      const nameTokenMatch = projectTokens.some((tok) =>
        baseLower.includes(tok),
      );
      const outgoingLinks = this.fmRepo.getRelatedNotePaths(file, reverseLinks);
      const linksToProject = outgoingLinks.includes(project.filePath);

      if (!sameFolder && !sharedTag && !nameTokenMatch && !linksToProject) {
        continue;
      }

      let previewText = "";
      if (contentReads < MAX_CONTENT_READS) {
        contentReads += 1;
        const content = await this.fmRepo.readContent(file);
        previewText = content.slice(0, 600);
      }

      candidates.push({
        filePath: file.path,
        basename: file.basename,
        frontmatter: fm,
        tags,
        outgoingLinks,
        previewText,
      });
    }

    return suggestNoteRelationships({
      project,
      projectTasks,
      alreadyLinkedPaths,
      candidates,
    });
  }

  async acceptRelationshipSuggestion(
    projectId: string,
    suggestion: RelationshipSuggestion,
  ): Promise<boolean> {
    this.requireEnabled("relationshipSuggestions");
    return this.knowledgeService.linkNoteToProject(
      projectId,
      suggestion.filePath,
      suggestion.suggestedCategory,
      false,
    );
  }

  private requireEnabled(feature: keyof KnowledgeAutomationFeatures): void {
    if (!this.isEnabled()) {
      throw new Error(
        "Knowledge Automation is currently disabled. Enable it in Settings → Knowledge Automation.",
      );
    }
    if (!this.isFeatureEnabled(feature)) {
      throw new Error(
        `Automation feature "${feature}" is disabled in Settings.`,
      );
    }
  }
}
