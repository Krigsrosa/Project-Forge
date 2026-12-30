import type { TFile } from "obsidian";
import type {
  CreateDecisionInput,
  CreateGalleryItemInput,
  CreateLabTestInput,
  DecisionRecord,
  GalleryRecord,
  KnowledgeCategory,
  KnowledgeTimelineEvent,
  KnowledgeTimelineEventKind,
  LabTestRecord,
  LabTestStatus,
  ProjectForgeSettings,
  RelatedNoteRecord,
  RelatedNoteSource,
  UnifiedGalleryItem,
  UpdateDecisionInput,
  UpdateLabTestInput,
} from "../models/types";
import type { FrontmatterRepository } from "../storage/FrontmatterRepository";
import type { MarkdownRepository } from "../storage/MarkdownRepository";
import {
  formatLocalDateToIso,
  isValidDateRange,
  isValidIsoDate,
} from "../utils/dates";
import {
  generateDecisionId,
  generateGalleryItemId,
  generateLabTestId,
  isValidForgeId,
} from "../utils/identifiers";
import { normalizeFolderPath, parseOptionList } from "../utils/validation";
import {
  buildUnifiedProjectGallery,
  cleanGalleryPath,
  deleteGalleryItemFromMarkdown,
  detectGalleryItemKind,
  upsertGalleryItemInMarkdown,
} from "./GalleryParser";
import { normalizeNotePathList } from "./MarkdownSectionUtils";
import {
  appendRelatedNoteToMarkdown,
  buildKnowledgeTimeline,
  classifyKnowledgeCategory,
  deleteDecisionFromMarkdown,
  deleteLabTestFromMarkdown,
  extractMeetingMetadata,
  extractNoteDate,
  extractNotePreview,
  matchesProjectMetadata,
  parseRelatedNoteLinksFromMarkdown,
  removeRelatedNoteFromMarkdown,
  upsertDecisionInMarkdown,
  upsertLabTestInMarkdown,
} from "./KnowledgeParser";
import type { ProjectIndexer } from "./ProjectIndexer";
import { sanitizeFileName } from "./ProjectParser";
import {
  DEFAULT_ANALYSIS_NOTE_TEMPLATE,
  DEFAULT_MEETING_NOTE_TEMPLATE,
  renderQuickNoteTemplate,
} from "./templates";

export interface LinkableNoteCandidate {
  filePath: string;
  basename: string;
  alreadyLinked: boolean;
}

export interface CreateMeetingNoteInput {
  title: string;
  date?: string;
  meetingType?: string;
  attendees?: string[];
}

export interface CreateAnalysisNoteInput {
  title: string;
  startDate?: string;
  endDate?: string;
  status?: string;
}

/**
 * Core service for Knowledge Management:
 * - Non-destructive related note discovery (manual, outgoing, backlinks, metadata)
 * - Flexible, template-free meeting note analysis + quick Meeting/Analysis note creation
 * - Markdown-persisted Decision Log (`## Decisions`) with evidence attachments
 * - Markdown-persisted Laboratory Test Traceability (`## Lab Tests`)
 * - Chronological Knowledge Timeline
 */
export class KnowledgeService {
  private readonly fmRepo: FrontmatterRepository;
  private readonly mdRepo: MarkdownRepository;
  private readonly indexer: ProjectIndexer;
  private readonly getSettings?: () => ProjectForgeSettings;

  constructor(
    fmRepo: FrontmatterRepository,
    mdRepo: MarkdownRepository,
    indexer: ProjectIndexer,
    getSettings?: () => ProjectForgeSettings,
  ) {
    this.fmRepo = fmRepo;
    this.mdRepo = mdRepo;
    this.indexer = indexer;
    this.getSettings = getSettings;
  }

  /**
   * Discovers and enriches all notes related to `projectId` without modifying
   * any existing note in the vault.
   */
  async getRelatedNotes(projectId: string): Promise<RelatedNoteRecord[]> {
    const project = this.indexer.getById(projectId);
    if (!project) return [];

    const projectFile = this.fmRepo.getFileByPath(project.filePath);
    if (!projectFile) return [];

    const projectContent = await this.fmRepo.readContent(projectFile);
    const projectTasks = this.indexer.getTasksByProjectId(projectId);

    const entryByPath = new Map<
      string,
      {
        file: TFile;
        sources: Set<RelatedNoteSource>;
        explicitCategory: KnowledgeCategory | null;
      }
    >();

    const registerCandidate = (
      file: TFile | null,
      source: RelatedNoteSource,
      explicitCategory: KnowledgeCategory | null = null,
    ) => {
      if (!file || file.path === projectFile.path) return;
      let existing = entryByPath.get(file.path);
      if (!existing) {
        existing = {
          file,
          sources: new Set(),
          explicitCategory,
        };
        entryByPath.set(file.path, existing);
      }
      existing.sources.add(source);
      if (explicitCategory && !existing.explicitCategory) {
        existing.explicitCategory = explicitCategory;
      }
    };

    // 1. Manual links under `## Related Notes` and `## Documents`
    const manualLinks = parseRelatedNoteLinksFromMarkdown(projectContent);
    for (const item of manualLinks) {
      const resolved = this.fmRepo.resolveLinkTarget(
        item.linkTarget,
        projectFile.path,
      );
      registerCandidate(resolved, "manual", item.category);
    }

    // 2. Outgoing links & incoming backlinks via Obsidian MetadataCache
    const { outgoing, backlinks } =
      this.fmRepo.getOutgoingAndBacklinkPaths(projectFile);
    for (const path of outgoing) {
      const file = this.fmRepo.getFileByPath(path);
      if (!file) continue;
      registerCandidate(file, "outgoing");
    }
    for (const path of backlinks) {
      const file = this.fmRepo.getFileByPath(path);
      if (!file) continue;
      registerCandidate(file, "backlink");
    }

    // 3. Automatic detection through YAML metadata (`project_id` / `project`)
    for (const candidateFile of this.fmRepo.getMarkdownFiles()) {
      if (candidateFile.path === projectFile.path) continue;
      const fm = this.fmRepo.readFrontmatter(candidateFile);
      if (matchesProjectMetadata(fm, project)) {
        registerCandidate(candidateFile, "metadata");
      }
    }

    // Build enriched records with previews & flexible meeting extraction
    const records: RelatedNoteRecord[] = [];
    for (const entry of entryByPath.values()) {
      const fm = this.fmRepo.readFrontmatter(entry.file);
      const content = await this.fmRepo.readContent(entry.file);
      const category = classifyKnowledgeCategory(
        entry.explicitCategory,
        fm,
        entry.file.path,
        entry.file.basename,
      );
      const modifiedAt = entry.file.stat?.mtime ?? 0;
      const noteDate = extractNoteDate(fm, entry.file.basename, modifiedAt);
      const preview = extractNotePreview(content);
      const meetingSummary =
        category === "meeting"
          ? extractMeetingMetadata(
              entry.file.path,
              entry.file.basename,
              fm,
              content,
              projectTasks,
              modifiedAt,
            )
          : null;

      records.push({
        filePath: entry.file.path,
        basename: entry.file.basename,
        category,
        sources: [...entry.sources],
        preview,
        noteDate,
        modifiedAt,
        meetingSummary,
      });
    }

    return records.sort((a, b) => {
      if (a.noteDate && b.noteDate && a.noteDate !== b.noteDate) {
        return b.noteDate.localeCompare(a.noteDate);
      }
      return a.basename.localeCompare(b.basename, undefined, {
        sensitivity: "base",
      });
    });
  }

  /**
   * Searches existing vault Markdown notes for search-based linking.
   */
  async searchLinkableNotes(
    projectId: string,
    query = "",
  ): Promise<LinkableNoteCandidate[]> {
    const project = this.indexer.getById(projectId);
    if (!project) return [];

    const existing = await this.getRelatedNotes(projectId);
    const linkedPaths = new Set(existing.map((n) => n.filePath));
    const q = query.trim().toLowerCase();

    return this.fmRepo
      .getMarkdownFiles()
      .filter((file) => {
        if (file.path === project.filePath) return false;
        if (!q) return true;
        return (
          file.path.toLowerCase().includes(q) ||
          file.basename.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((file) => ({
        filePath: file.path,
        basename: file.basename,
        alreadyLinked: linkedPaths.has(file.path),
      }));
  }

  /**
   * Links an existing Obsidian note to a project by appending a standard
   * `[[wikilink]]` inside the project note's `## Related Notes` section.
   *
   * Existing target notes remain 100% untouched unless `stampTargetMetadata`
   * is explicitly set to `true` by the user.
   */
  async linkNoteToProject(
    projectId: string,
    targetFilePath: string,
    category: KnowledgeCategory = "general",
    stampTargetMetadata = false,
  ): Promise<boolean> {
    const { project, file: projectFile } = this.requireProjectFile(projectId);
    const targetFile = this.fmRepo.getFileByPath(targetFilePath);
    if (!targetFile) {
      throw new Error(
        `Note "${targetFilePath}" could not be found in the vault.`,
      );
    }
    if (targetFile.path === projectFile.path) {
      throw new Error("A project note cannot be linked to itself.");
    }

    const linkText = targetFile.path.replace(/\.md$/i, "");
    let added = false;

    const updatedProjectMd = await this.mdRepo.processMarkdown(
      projectFile,
      (content) => {
        const res = appendRelatedNoteToMarkdown(content, linkText, category);
        added = res.added;
        return res.content;
      },
    );

    // Strictly opt-in: never touch existing notes unless explicitly requested
    if (stampTargetMetadata) {
      await this.fmRepo.updateFrontmatter(targetFile, {
        project_id: project.id,
      });
    }

    await this.indexer.indexFileContent(projectFile, updatedProjectMd);
    return added;
  }

  /**
   * Removes a manual `[[wikilink]]` from the project note's `## Related Notes`
   * section without modifying the linked note itself.
   */
  async unlinkNoteFromProject(
    projectId: string,
    targetFilePath: string,
  ): Promise<boolean> {
    const { file: projectFile } = this.requireProjectFile(projectId);
    let removed = false;

    const updatedProjectMd = await this.mdRepo.processMarkdown(
      projectFile,
      (content) => {
        const res = removeRelatedNoteFromMarkdown(content, targetFilePath);
        removed = res.removed;
        return res.content;
      },
    );

    if (removed) {
      await this.indexer.indexFileContent(projectFile, updatedProjectMd);
    }
    return removed;
  }

  // ==========================================================================
  // Decision Log CRUD
  // ==========================================================================

  getDecisions(projectId: string): DecisionRecord[] {
    const decisions = this.indexer.getDecisionsByProjectId(projectId);
    return decisions.sort((a, b) => {
      if (a.date && b.date && a.date !== b.date) {
        return b.date.localeCompare(a.date);
      }
      if (a.date && !b.date) return -1;
      if (!a.date && b.date) return 1;
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    });
  }

  async createDecision(
    projectId: string,
    input: CreateDecisionInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<DecisionRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Decision title is required.");
    }

    const date = normalizeOptionalDate(input.date ?? todayIso, "Decision date");
    const existing = this.indexer.getDecisionsByProjectId(project.id);
    const id = this.generateUniqueDecisionId(existing);

    const decision: Omit<DecisionRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      title,
      date,
      context: input.context?.trim() ?? "",
      relatedNotes: normalizeNotes(input.relatedNotes ?? []),
      relatedTasks: normalizeTaskRefs(input.relatedTasks ?? []),
      attachments: normalizeNotes(input.attachments ?? []),
    };

    const updatedMd = await this.mdRepo.processMarkdown(file, (content) =>
      upsertDecisionInMarkdown(content, decision),
    );
    await this.indexer.indexFileContent(file, updatedMd);

    const indexed = this.indexer
      .getDecisionsByProjectId(project.id)
      .find((d) => d.id === id);
    if (!indexed) {
      throw new Error(
        "Decision was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async updateDecision(
    projectId: string,
    decisionId: string,
    updates: UpdateDecisionInput,
  ): Promise<DecisionRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getDecisionsByProjectId(project.id);
    const existing = existingList.find((d) => d.id === decisionId);
    if (!existing) {
      throw new Error(`Decision "${decisionId}" not found.`);
    }

    const title =
      updates.title !== undefined ? updates.title.trim() : existing.title;
    if (title.length === 0) {
      throw new Error("Decision title cannot be empty.");
    }

    const date =
      updates.date !== undefined
        ? normalizeOptionalDate(updates.date, "Decision date")
        : existing.date;

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueDecisionId(existingList);

    const nextDecision: Omit<DecisionRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      title,
      date,
      context:
        updates.context !== undefined
          ? updates.context.trim()
          : existing.context,
      relatedNotes:
        updates.relatedNotes !== undefined
          ? normalizeNotes(updates.relatedNotes)
          : existing.relatedNotes,
      relatedTasks:
        updates.relatedTasks !== undefined
          ? normalizeTaskRefs(updates.relatedTasks)
          : existing.relatedTasks,
      attachments:
        updates.attachments !== undefined
          ? normalizeNotes(updates.attachments)
          : existing.attachments,
    };

    const updatedMd = await this.mdRepo.processMarkdown(file, (content) =>
      upsertDecisionInMarkdown(content, nextDecision, existing.lineIndex),
    );
    await this.indexer.indexFileContent(file, updatedMd);

    const indexed = this.indexer
      .getDecisionsByProjectId(project.id)
      .find((d) => d.id === persistentId);
    if (!indexed) {
      throw new Error(
        "Decision was updated in Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async deleteDecision(
    projectId: string,
    decisionId: string,
  ): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getDecisionsByProjectId(project.id)
      .find((d) => d.id === decisionId);
    if (!existing) return false;

    let deleted = false;
    const updatedMd = await this.mdRepo.processMarkdown(file, (content) => {
      const res = deleteDecisionFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      deleted = res.deleted;
      return res.content;
    });

    if (deleted) {
      await this.indexer.indexFileContent(file, updatedMd);
    }
    return deleted;
  }

  // ==========================================================================
  // Laboratory Test Traceability CRUD (`## Lab Tests`)
  // ==========================================================================

  getLabTests(projectId: string): LabTestRecord[] {
    const list = this.indexer.getLabTestsByProjectId(projectId);
    return list.sort((a, b) => {
      const dateA = a.startDate ?? a.expectedEndDate ?? "";
      const dateB = b.startDate ?? b.expectedEndDate ?? "";
      if (dateA && dateB && dateA !== dateB) {
        return dateB.localeCompare(dateA);
      }
      return a.code.localeCompare(b.code, undefined, { sensitivity: "base" });
    });
  }

  async createLabTest(
    projectId: string,
    input: CreateLabTestInput,
  ): Promise<LabTestRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const code = input.code.trim();
    if (code.length === 0) {
      throw new Error("Laboratory test code is required.");
    }

    const startDate = normalizeOptionalDate(input.startDate, "Start date");
    const expectedEndDate = normalizeOptionalDate(
      input.expectedEndDate,
      "Expected end date",
    );
    const actualEndDate = normalizeOptionalDate(
      input.actualEndDate,
      "Actual end date",
    );
    if (!isValidDateRange(startDate, expectedEndDate)) {
      throw new Error("Expected end date cannot be earlier than start date.");
    }
    if (!isValidDateRange(startDate, actualEndDate)) {
      throw new Error("Actual end date cannot be earlier than start date.");
    }

    const existing = this.indexer.getLabTestsByProjectId(project.id);
    const id = this.generateUniqueLabTestId(existing);
    const status: LabTestStatus = input.status ?? "planned";

    const labTest: Omit<LabTestRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      code,
      title: input.title?.trim() ?? "",
      status,
      startDate,
      expectedEndDate,
      actualEndDate,
      reportNote: (input.reportNote ?? "").replace(/^\[\[|\]\]$/g, "").trim(),
      reportAttachments: normalizeNotes(input.reportAttachments ?? []),
      notes: input.notes?.trim() ?? "",
    };

    const updatedMd = await this.mdRepo.processMarkdown(file, (content) =>
      upsertLabTestInMarkdown(content, labTest),
    );
    await this.indexer.indexFileContent(file, updatedMd);

    const indexed = this.indexer
      .getLabTestsByProjectId(project.id)
      .find((item) => item.id === id);
    if (!indexed) {
      throw new Error(
        "Lab test was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async updateLabTest(
    projectId: string,
    labTestId: string,
    updates: UpdateLabTestInput,
  ): Promise<LabTestRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getLabTestsByProjectId(project.id);
    const existing = existingList.find((item) => item.id === labTestId);
    if (!existing) {
      throw new Error(`Lab test "${labTestId}" not found.`);
    }

    const code =
      updates.code !== undefined ? updates.code.trim() : existing.code;
    if (code.length === 0) {
      throw new Error("Laboratory test code cannot be empty.");
    }

    const startDate =
      updates.startDate !== undefined
        ? normalizeOptionalDate(updates.startDate, "Start date")
        : existing.startDate;
    const expectedEndDate =
      updates.expectedEndDate !== undefined
        ? normalizeOptionalDate(updates.expectedEndDate, "Expected end date")
        : existing.expectedEndDate;
    const actualEndDate =
      updates.actualEndDate !== undefined
        ? normalizeOptionalDate(updates.actualEndDate, "Actual end date")
        : existing.actualEndDate;

    if (!isValidDateRange(startDate, expectedEndDate)) {
      throw new Error("Expected end date cannot be earlier than start date.");
    }
    if (!isValidDateRange(startDate, actualEndDate)) {
      throw new Error("Actual end date cannot be earlier than start date.");
    }

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueLabTestId(existingList);

    const nextLabTest: Omit<LabTestRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      code,
      title:
        updates.title !== undefined ? updates.title.trim() : existing.title,
      status: updates.status ?? existing.status,
      startDate,
      expectedEndDate,
      actualEndDate,
      reportNote:
        updates.reportNote !== undefined
          ? updates.reportNote.replace(/^\[\[|\]\]$/g, "").trim()
          : existing.reportNote,
      reportAttachments:
        updates.reportAttachments !== undefined
          ? normalizeNotes(updates.reportAttachments)
          : existing.reportAttachments,
      notes:
        updates.notes !== undefined ? updates.notes.trim() : existing.notes,
    };

    const updatedMd = await this.mdRepo.processMarkdown(file, (content) =>
      upsertLabTestInMarkdown(content, nextLabTest, existing.lineIndex),
    );
    await this.indexer.indexFileContent(file, updatedMd);

    const indexed = this.indexer
      .getLabTestsByProjectId(project.id)
      .find((item) => item.id === persistentId);
    if (!indexed) {
      throw new Error(
        "Lab test was updated in Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async deleteLabTest(projectId: string, labTestId: string): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getLabTestsByProjectId(project.id)
      .find((item) => item.id === labTestId);
    if (!existing) return false;

    let deleted = false;
    const updatedMd = await this.mdRepo.processMarkdown(file, (content) => {
      const res = deleteLabTestFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      deleted = res.deleted;
      return res.content;
    });

    if (deleted) {
      await this.indexer.indexFileContent(file, updatedMd);
    }
    return deleted;
  }

  // ==========================================================================
  // Attachments & Vault File Pickers (stored in `<project>/documentation/`)
  // ==========================================================================

  /**
   * Saves a binary file (PDF, PNG, DOCX, XLSX, etc.) into the project's
   * `documentation` subfolder (or a custom subfolder) without overwriting
   * existing files, returning the created vault-relative path.
   */
  async saveAttachmentToProjectFolder(
    projectId: string,
    fileName: string,
    data: ArrayBuffer,
    subfolder = "documentation",
  ): Promise<string> {
    const { project } = this.requireProjectFile(projectId);
    const targetFolder = normalizeFolderPath(
      [project.folderPath, subfolder].filter((s) => s.length > 0).join("/"),
    );
    const created = await this.fmRepo.createBinaryFile(
      targetFolder,
      fileName,
      data,
    );
    return created.path;
  }

  /**
   * Lists existing non-Markdown files in the vault (prioritizing files inside
   * the project's folder) for attachment pickers.
   */
  getVaultAttachmentFiles(projectId?: string): TFile[] {
    const project = projectId ? this.indexer.getById(projectId) : null;
    const prefix =
      project && project.folderPath.length > 0 ? `${project.folderPath}/` : "";
    return this.fmRepo
      .getAllFiles()
      .filter((f) => f.extension.toLowerCase() !== "md")
      .sort((a, b) => {
        const aInProj = prefix.length > 0 && a.path.startsWith(prefix) ? 0 : 1;
        const bInProj = prefix.length > 0 && b.path.startsWith(prefix) ? 0 : 1;
        if (aInProj !== bInProj) return aInProj - bInProj;
        return a.path.localeCompare(b.path);
      });
  }

  /**
   * Lists Markdown notes in the vault (excluding the project's own note and
   * prioritizing notes inside the project's folder) for dropdown selectors.
   */
  getVaultMarkdownNotes(projectId?: string): TFile[] {
    const project = projectId ? this.indexer.getById(projectId) : null;
    const prefix =
      project && project.folderPath.length > 0 ? `${project.folderPath}/` : "";
    return this.fmRepo
      .getMarkdownFiles()
      .filter((f) => !project || f.path !== project.filePath)
      .sort((a, b) => {
        const aInProj = prefix.length > 0 && a.path.startsWith(prefix) ? 0 : 1;
        const bInProj = prefix.length > 0 && b.path.startsWith(prefix) ? 0 : 1;
        if (aInProj !== bInProj) return aInProj - bInProj;
        return a.path.localeCompare(b.path);
      });
  }

  // ==========================================================================
  // Quick Note Creation from Templates (Meeting & Analysis)
  // ==========================================================================

  /**
   * Creates a new Meeting note inside `<projectFolder>/meetings/` using the
   * user's custom meeting template (if configured) or the built-in template,
   * links it to the project, and returns the created file.
   */
  async createMeetingNote(
    projectId: string,
    input: CreateMeetingNoteInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TFile> {
    const { project } = this.requireProjectFile(projectId);
    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Meeting title is required.");
    }
    const date =
      normalizeOptionalDate(input.date ?? todayIso, "Meeting date") ?? todayIso;

    const template = await this.resolveQuickNoteTemplate(
      "meeting",
      DEFAULT_MEETING_NOTE_TEMPLATE,
    );
    const markdown = renderQuickNoteTemplate(template, {
      title,
      project_name: project.name,
      project_id: project.id,
      project_path: project.filePath,
      project_folder: project.folderPath,
      date,
      meeting_type: input.meetingType?.trim() || "Weekly",
      attendees: input.attendees ?? [],
    });

    const folderPath = normalizeFolderPath(
      [project.folderPath, "meetings"].filter((s) => s.length > 0).join("/"),
    );
    const baseFileName = title.startsWith(date)
      ? sanitizeFileName(title)
      : sanitizeFileName(`${date} - ${title}`);

    const created = await this.fmRepo.createProjectNote(
      folderPath,
      baseFileName,
      markdown,
    );
    await this.linkNoteToProject(project.id, created.path, "meeting", false);
    return created;
  }

  /**
   * Creates a new Analysis note inside `<projectFolder>/analysis/` using the
   * user's custom analysis template (if configured) or the built-in template,
   * links it to the project, and returns the created file.
   */
  async createAnalysisNote(
    projectId: string,
    input: CreateAnalysisNoteInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<TFile> {
    const { project } = this.requireProjectFile(projectId);
    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Analysis title is required.");
    }
    const startDate =
      normalizeOptionalDate(input.startDate ?? todayIso, "Start date") ??
      todayIso;
    const endDate = normalizeOptionalDate(input.endDate, "End date");
    if (!isValidDateRange(startDate, endDate)) {
      throw new Error("End date cannot be earlier than start date.");
    }

    const template = await this.resolveQuickNoteTemplate(
      "analysis",
      DEFAULT_ANALYSIS_NOTE_TEMPLATE,
    );
    const markdown = renderQuickNoteTemplate(template, {
      title,
      project_name: project.name,
      project_id: project.id,
      project_path: project.filePath,
      project_folder: project.folderPath,
      date: startDate,
      end_date: endDate ?? "",
      status: input.status?.trim() || "active",
    });

    const folderPath = normalizeFolderPath(
      [project.folderPath, "analysis"].filter((s) => s.length > 0).join("/"),
    );
    const baseFileName = sanitizeFileName(title);

    const created = await this.fmRepo.createProjectNote(
      folderPath,
      baseFileName,
      markdown,
    );
    await this.linkNoteToProject(project.id, created.path, "analysis", false);
    return created;
  }

  private async resolveQuickNoteTemplate(
    kind: "meeting" | "analysis",
    fallback: string,
  ): Promise<string> {
    const settings = this.getSettings?.();
    const customPath =
      kind === "meeting"
        ? settings?.customMeetingTemplatePath
        : settings?.customAnalysisTemplatePath;
    if (customPath && customPath.length > 0) {
      const file = this.fmRepo.getFileByPath(customPath);
      if (file) {
        return this.fmRepo.readContent(file);
      }
    }
    return fallback;
  }

  // ==========================================================================
  // Chronological Knowledge Timeline
  // ==========================================================================

  async getKnowledgeTimeline(
    projectId: string,
    allowedKinds?: ReadonlySet<KnowledgeTimelineEventKind>,
  ): Promise<KnowledgeTimelineEvent[]> {
    const relatedNotes = await this.getRelatedNotes(projectId);
    const decisions = this.getDecisions(projectId);
    const labTests = this.getLabTests(projectId);
    const tasks = this.indexer.getTasksByProjectId(projectId);
    const milestones = this.indexer.getMilestonesByProjectId(projectId);

    return buildKnowledgeTimeline(
      relatedNotes,
      decisions,
      tasks,
      milestones,
      allowedKinds,
      labTests,
    );
  }

  getGalleryItems(projectId: string): GalleryRecord[] {
    return this.indexer.getGalleryByProjectId(projectId);
  }

  /**
   * Returns deduplicated gallery items combining explicit `## Gallery` links,
   * Decision attachments, and Lab Test attachments.
   */
  getUnifiedGallery(projectId: string): UnifiedGalleryItem[] {
    const galleryItems = this.indexer.getGalleryByProjectId(projectId);
    const decisions = this.indexer.getDecisionsByProjectId(projectId);
    const labTests = this.indexer.getLabTestsByProjectId(projectId);
    return buildUnifiedProjectGallery(galleryItems, decisions, labTests);
  }

  async addGalleryItem(
    projectId: string,
    input: CreateGalleryItemInput,
  ): Promise<GalleryRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const cleanedPath = cleanGalleryPath(input.filePath);
    if (!cleanedPath) {
      throw new Error("A file path is required for a gallery item.");
    }

    const existing = this.indexer.getGalleryByProjectId(project.id);
    const duplicate = existing.find(
      (item) => item.filePath.toLowerCase() === cleanedPath.toLowerCase(),
    );
    if (duplicate) {
      return duplicate;
    }

    const id = this.generateUniqueGalleryId(existing);
    const kind = input.kind ?? detectGalleryItemKind(cleanedPath);
    const nextItem: Omit<GalleryRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      filePath: cleanedPath,
      kind,
      caption: input.caption?.trim() ?? "",
    };

    const updated = await this.mdRepo.processMarkdown(file, (content) =>
      upsertGalleryItemInMarkdown(content, nextItem),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getGalleryByProjectId(project.id)
      .find((item) => item.id === id);
    if (!indexed) {
      throw new Error(
        "Gallery item was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async removeGalleryItem(
    projectId: string,
    galleryId: string,
  ): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getGalleryByProjectId(project.id)
      .find((item) => item.id === galleryId);
    if (!existing) {
      return false;
    }

    let wasDeleted = false;
    const updated = await this.mdRepo.processMarkdown(file, (content) => {
      const result = deleteGalleryItemFromMarkdown(
        content,
        existing.id,
        existing.lineIndex,
      );
      wasDeleted = result.deleted;
      return result.content;
    });

    if (wasDeleted) {
      await this.indexer.indexFileContent(file, updated);
    }
    return wasDeleted;
  }

  async openNote(
    filePathOrLink: string,
    projectId?: string,
    newLeaf = false,
  ): Promise<void> {
    const direct = this.fmRepo.getFileByPath(filePathOrLink);
    if (direct) {
      await this.fmRepo.openFile(direct.path, newLeaf);
      return;
    }
    const project = projectId ? this.indexer.getById(projectId) : null;
    await this.mdRepo.openLinkedNote(
      filePathOrLink,
      project?.filePath ?? "",
      newLeaf,
    );
  }

  private requireProjectFile(projectId: string) {
    const project = this.indexer.getById(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }
    const file = this.fmRepo.getFileByPath(project.filePath);
    if (!file) {
      throw new Error(
        `Project Markdown file "${project.filePath}" could not be found.`,
      );
    }
    return { project, file };
  }

  private generateUniqueDecisionId(
    existing: readonly DecisionRecord[],
  ): string {
    const used = new Set(existing.map((d) => d.id));
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateDecisionId();
      if (!used.has(candidate)) return candidate;
    }
    return generateDecisionId();
  }

  private generateUniqueLabTestId(existing: readonly LabTestRecord[]): string {
    const used = new Set(existing.map((item) => item.id));
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateLabTestId();
      if (!used.has(candidate)) return candidate;
    }
    return generateLabTestId();
  }

  private generateUniqueGalleryId(existing: readonly GalleryRecord[]): string {
    const used = new Set(existing.map((item) => item.id));
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateGalleryItemId();
      if (!used.has(candidate)) return candidate;
    }
    return generateGalleryItemId();
  }
}

function normalizeOptionalDate(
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

function normalizeNotes(notes: readonly string[]): string[] {
  return normalizeNotePathList(notes);
}

function normalizeTaskRefs(taskIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of parseOptionList(taskIds.join(","))) {
    if (!isValidForgeId(raw, "pft")) {
      throw new Error(`Invalid task ID "${raw}". Expected "pft-..." format.`);
    }
    if (!seen.has(raw)) {
      seen.add(raw);
      result.push(raw);
    }
  }
  return result;
}
