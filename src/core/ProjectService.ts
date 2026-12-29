import type {
  CreateProjectInput,
  ProjectFilter,
  ProjectForgeSettings,
  ProjectRecord,
  ProjectSortOptions,
  RelatedUnfiledNote,
  UpdateProjectInput,
} from "../models/types";
import type { FrontmatterRepository } from "../storage/FrontmatterRepository";
import { isValidDateRange, isValidIsoDate } from "../utils/dates";
import { generateProjectId } from "../utils/identifiers";
import {
  isValidProgress,
  normalizeFolderPath,
  parseOptionList,
} from "../utils/validation";
import type { EventBus } from "./EventBus";
import {
  classifyKnowledgeCategory,
  matchesProjectMetadata,
} from "./KnowledgeParser";
import type { ProjectIndexer } from "./ProjectIndexer";
import {
  buildProjectNoteMarkdown,
  filterAndSortProjects,
  isPathInScope,
  sanitizeFileName,
} from "./ProjectParser";
import {
  getBuiltInTemplate,
  renderTemplateBody,
  stripLeadingFrontmatter,
} from "./templates";

/**
 * Core application service for creating, editing, querying, and opening
 * projects while enforcing validation, duplicate prevention, and YAML
 * preservation invariants.
 */
export class ProjectService {
  private readonly repository: FrontmatterRepository;
  private readonly indexer: ProjectIndexer;
  private readonly eventBus: EventBus;
  private readonly getSettings: () => ProjectForgeSettings;

  constructor(
    repository: FrontmatterRepository,
    indexer: ProjectIndexer,
    eventBus: EventBus,
    getSettings: () => ProjectForgeSettings,
  ) {
    this.repository = repository;
    this.indexer = indexer;
    this.eventBus = eventBus;
    this.getSettings = getSettings;
  }

  getProjects(
    filter: ProjectFilter = {},
    sort: ProjectSortOptions = { field: "name", direction: "asc" },
  ): ProjectRecord[] {
    const settings = this.getSettings();
    return filterAndSortProjects(
      this.indexer.getAllProjects(),
      filter,
      sort,
      settings.availablePriorities,
      settings.availableStatuses,
    );
  }

  getProjectById(projectId: string): ProjectRecord | null {
    return this.indexer.getById(projectId);
  }

  getProjectByPath(filePath: string): ProjectRecord | null {
    return this.indexer.getByPath(filePath);
  }

  getAvailableFolders(): string[] {
    return this.repository.getAvailableFolders();
  }

  /**
   * Creates a new Markdown project note with validated metadata, a guaranteed
   * unique `pf-*` ID, duplicate protection, and the selected template body.
   */
  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    const settings = this.getSettings();
    const name = input.name.trim();
    if (name.length === 0) {
      throw new Error("Project name is required.");
    }

    const startDate = normalizeOptionalDate(input.startDate, "Start date");
    const endDate = normalizeOptionalDate(input.endDate, "End date");
    if (!isValidDateRange(startDate, endDate)) {
      throw new Error("End date cannot be earlier than start date.");
    }

    const progress =
      input.progress === undefined || input.progress === null
        ? null
        : Math.round(input.progress);
    if (!isValidProgress(progress)) {
      throw new Error("Progress must be a number between 0 and 100.");
    }

    const fileName = sanitizeFileName(name);
    const rootFolder = normalizeFolderPath(
      input.folderPath !== undefined
        ? input.folderPath
        : settings.defaultProjectFolder,
    );
    const folderPath = settings.createProjectDedicatedFolder
      ? normalizeFolderPath(
          rootFolder.length > 0 ? `${rootFolder}/${fileName}` : fileName,
        )
      : rootFolder;

    const plannedFilePath =
      folderPath.length > 0 ? `${folderPath}/${fileName}.md` : `${fileName}.md`;
    if (
      !isPathInScope(
        plannedFilePath,
        settings.managedFolders,
        settings.excludedFolders,
      )
    ) {
      throw new Error(
        `Target folder "${folderPath || "vault root"}" is outside your configured vault scope.`,
      );
    }

    if (this.indexer.hasProjectWithNameInFolder(name, folderPath)) {
      const locationLabel = folderPath || "vault root";
      throw new Error(
        `A project named "${name}" already exists in ${locationLabel}.`,
      );
    }

    const id = this.generateUniqueProjectId();
    const status = input.status?.trim() || settings.defaultStatus;
    const priority = input.priority?.trim() || settings.defaultPriority;
    const description = input.description?.trim() ?? "";
    const category = input.category?.trim() ?? "";
    const owner = input.owner?.trim() ?? "";
    const tags = normalizeTags(input.tags ?? []);

    const templateBody = await this.resolveTemplateBody(
      input.templateId ?? settings.defaultTemplateId,
      settings,
    );

    const renderedBody = renderTemplateBody(templateBody, {
      project_name: name,
      description,
      status,
      priority,
      start_date: startDate ?? "",
      end_date: endDate ?? "",
      owner,
      project_folder: folderPath,
      project_id: id,
    });

    const frontmatterValues = {
      type: settings.projectTypeValue,
      id,
      name,
      description,
      category,
      status,
      priority,
      startDate,
      endDate,
      progress,
      owner,
      tags,
    };

    const markdown = buildProjectNoteMarkdown(
      frontmatterValues,
      settings.propertyMapping,
      renderedBody,
    );

    const file = await this.repository.createProjectNote(
      folderPath,
      fileName,
      markdown,
    );

    if (settings.createProjectSubfolders && folderPath.length > 0) {
      await this.ensureSubfoldersForPath(
        folderPath,
        settings.projectSubfolders,
      );
    }

    // Index immediately with known frontmatter so the UI updates even before
    // Obsidian finishes asynchronously refreshing MetadataCache.
    const mapping = settings.propertyMapping;
    const initialFrontmatter: Record<string, unknown> = {
      [mapping.type]: frontmatterValues.type,
      [mapping.id]: frontmatterValues.id,
      [mapping.name]: frontmatterValues.name,
      [mapping.status]: frontmatterValues.status,
      [mapping.priority]: frontmatterValues.priority,
      [mapping.owner]: frontmatterValues.owner,
      [mapping.tags]: frontmatterValues.tags,
    };
    if (frontmatterValues.description) {
      initialFrontmatter[mapping.description] = frontmatterValues.description;
    }
    if (frontmatterValues.category) {
      initialFrontmatter[mapping.category] = frontmatterValues.category;
    }
    if (frontmatterValues.startDate) {
      initialFrontmatter[mapping.startDate] = frontmatterValues.startDate;
    }
    if (frontmatterValues.endDate) {
      initialFrontmatter[mapping.endDate] = frontmatterValues.endDate;
    }
    if (frontmatterValues.progress !== null) {
      initialFrontmatter[mapping.progress] = frontmatterValues.progress;
    }

    const record = await this.indexer.indexFile(file, initialFrontmatter);
    if (!record) {
      throw new Error(
        `Project note was created at "${file.path}", but that folder is outside your configured vault scope.`,
      );
    }

    this.eventBus.emit("project:created", { project: record });
    return record;
  }

  /**
   * Updates editable project metadata in place using `processFrontMatter`,
   * strictly preserving all unrelated existing YAML properties and body text.
   */
  async updateProject(
    projectIdOrPath: string,
    updates: UpdateProjectInput,
  ): Promise<ProjectRecord> {
    const existing =
      this.indexer.getById(projectIdOrPath) ??
      this.indexer.getByPath(projectIdOrPath);

    if (!existing) {
      throw new Error(`Project "${projectIdOrPath}" not found.`);
    }

    const file = this.repository.getFileByPath(existing.filePath);
    if (!file) {
      throw new Error(
        `Project Markdown file "${existing.filePath}" no longer exists.`,
      );
    }

    const nextName =
      updates.name !== undefined ? updates.name.trim() : existing.name;
    if (nextName.length === 0) {
      throw new Error("Project name cannot be empty.");
    }

    if (
      updates.name !== undefined &&
      this.indexer.hasProjectWithNameInFolder(
        nextName,
        existing.folderPath,
        existing.filePath,
      )
    ) {
      throw new Error(
        `Another project named "${nextName}" already exists in this folder.`,
      );
    }

    const nextStartDate =
      updates.startDate !== undefined
        ? normalizeOptionalDate(updates.startDate, "Start date")
        : existing.startDate;
    const nextEndDate =
      updates.endDate !== undefined
        ? normalizeOptionalDate(updates.endDate, "End date")
        : existing.endDate;

    if (!isValidDateRange(nextStartDate, nextEndDate)) {
      throw new Error("End date cannot be earlier than start date.");
    }

    const nextProgress =
      updates.progress !== undefined
        ? updates.progress === null
          ? null
          : Math.round(updates.progress)
        : existing.progress;

    if (!isValidProgress(nextProgress)) {
      throw new Error("Progress must be a number between 0 and 100.");
    }

    const settings = this.getSettings();
    const mapping = settings.propertyMapping;
    const fmUpdates: Record<string, unknown> = {};
    const fmDeletes: string[] = [];

    // Persist a stable ID if editing a legacy project note that lacked one
    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueProjectId();
    if (!existing.hasExplicitId) {
      fmUpdates[mapping.id] = persistentId;
    }

    if (updates.name !== undefined) {
      fmUpdates[mapping.name] = nextName;
    }
    if (updates.description !== undefined) {
      const desc = updates.description.trim();
      if (desc.length > 0) {
        fmUpdates[mapping.description] = desc;
      } else {
        fmDeletes.push(mapping.description);
      }
    }
    if (updates.category !== undefined) {
      const cat = updates.category.trim();
      if (cat.length > 0) {
        fmUpdates[mapping.category] = cat;
      } else {
        fmDeletes.push(mapping.category);
      }
    }
    if (updates.status !== undefined && updates.status.trim().length > 0) {
      fmUpdates[mapping.status] = updates.status.trim();
    }
    if (updates.priority !== undefined && updates.priority.trim().length > 0) {
      fmUpdates[mapping.priority] = updates.priority.trim();
    }
    if (updates.startDate !== undefined) {
      if (nextStartDate) {
        fmUpdates[mapping.startDate] = nextStartDate;
      } else {
        fmDeletes.push(mapping.startDate);
      }
    }
    if (updates.endDate !== undefined) {
      if (nextEndDate) {
        fmUpdates[mapping.endDate] = nextEndDate;
      } else {
        fmDeletes.push(mapping.endDate);
      }
    }
    if (updates.progress !== undefined) {
      if (nextProgress !== null) {
        fmUpdates[mapping.progress] = nextProgress;
      } else {
        fmDeletes.push(mapping.progress);
      }
    }
    if (updates.owner !== undefined) {
      fmUpdates[mapping.owner] = updates.owner.trim();
    }
    if (updates.tags !== undefined) {
      fmUpdates[mapping.tags] = normalizeTags(updates.tags);
    }

    await this.repository.updateFrontmatter(file, fmUpdates, fmDeletes);

    // Recompute merged frontmatter snapshot for immediate reactive UI update.
    // Fall back to cached frontmatter when MetadataCache has not populated yet.
    const currentFm = {
      ...(this.repository.readFrontmatter(file) ??
        this.indexer.getCachedFrontmatter(file.path) ??
        {}),
    };
    for (const [key, value] of Object.entries(fmUpdates)) {
      currentFm[key] = value;
    }
    for (const key of fmDeletes) {
      delete currentFm[key];
    }

    const updated = await this.indexer.indexFile(file, currentFm);
    if (!updated) {
      throw new Error(`Failed to re-index updated project "${file.path}".`);
    }

    this.eventBus.emit("project:updated", { project: updated });
    return updated;
  }

  async openProjectNote(filePath: string, newLeaf = false): Promise<boolean> {
    return this.repository.openFile(filePath, newLeaf);
  }

  /**
   * Ensures auxiliary project subfolders (`meetings`, `analysis`, `references`,
   * `documentation` by default) exist inside the given project's folder.
   */
  async ensureProjectSubfolders(projectId: string): Promise<string[]> {
    const project = this.indexer.getById(projectId);
    if (!project || project.folderPath.length === 0) {
      return [];
    }
    const settings = this.getSettings();
    return this.ensureSubfoldersForPath(
      project.folderPath,
      settings.projectSubfolders,
    );
  }

  private async ensureSubfoldersForPath(
    projectFolder: string,
    subfolders: readonly string[],
  ): Promise<string[]> {
    const created: string[] = [];
    const base = normalizeFolderPath(projectFolder);
    if (!base) return created;

    for (const rawSub of subfolders) {
      const sub = normalizeFolderPath(rawSub);
      if (!sub) continue;
      const target = `${base}/${sub}`;
      await this.repository.ensureFolderExists(target);
      created.push(target);
    }
    return created;
  }

  /**
   * Scans the vault for Markdown notes outside `project.folderPath` that appear
   * related to the project by name, frontmatter metadata, or wikilinks, so the
   * user can optionally move them into the project's folder.
   */
  findRelatedUnfiledNotes(project: ProjectRecord): RelatedUnfiledNote[] {
    const projectFile = this.repository.getFileByPath(project.filePath);
    const linkedPaths = new Set<string>(
      projectFile ? this.repository.getRelatedNotePaths(projectFile) : [],
    );

    const projectFolderPrefix =
      project.folderPath.length > 0 ? `${project.folderPath}/` : "";
    const normalizedProjectName = normalizeForNameMatch(project.name);
    const projectTokens = extractMatchTokens(project.name);

    const results: RelatedUnfiledNote[] = [];

    for (const file of this.repository.getMarkdownFiles()) {
      if (file.path === project.filePath) continue;
      // Already inside the project's dedicated folder
      if (
        projectFolderPrefix.length > 0 &&
        file.path.startsWith(projectFolderPrefix)
      ) {
        continue;
      }
      // Never suggest moving another indexed project note
      if (this.indexer.getByPath(file.path) !== null) {
        continue;
      }

      const reasons: Array<"name" | "metadata" | "link"> = [];

      // 1. Name match (basename contains project name or all significant tokens)
      const normalizedBase = normalizeForNameMatch(file.basename);
      if (
        normalizedProjectName.length >= 3 &&
        (normalizedBase.includes(normalizedProjectName) ||
          (projectTokens.length >= 2 &&
            projectTokens.every((token) => normalizedBase.includes(token))))
      ) {
        reasons.push("name");
      }

      // 2. Metadata match (`project_id` / `project`)
      const fm = this.repository.readFrontmatter(file);
      if (matchesProjectMetadata(fm, project)) {
        reasons.push("metadata");
      }

      // 3. Direct wikilink / backlink
      if (linkedPaths.has(file.path)) {
        reasons.push("link");
      }

      if (reasons.length === 0) continue;

      const category = classifyKnowledgeCategory(
        null,
        fm,
        file.path,
        file.basename,
      );
      const suggestedSubfolder = mapCategoryToSubfolder(category);

      results.push({
        filePath: file.path,
        basename: file.basename,
        matchReasons: reasons,
        suggestedSubfolder,
      });
    }

    return results.sort((a, b) => a.filePath.localeCompare(b.filePath));
  }

  /**
   * Moves selected notes into the project's folder (or one of its auxiliary
   * subfolders) using Obsidian's `fileManager.renameFile` so wikilinks stay valid.
   */
  async moveNotesToProjectFolder(
    projectId: string,
    moves: ReadonlyArray<{ sourcePath: string; subfolder: string }>,
  ): Promise<{ moved: string[]; skipped: string[] }> {
    const project = this.indexer.getById(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }

    const moved: string[] = [];
    const skipped: string[] = [];

    for (const item of moves) {
      const file = this.repository.getFileByPath(item.sourcePath);
      if (!file) {
        skipped.push(item.sourcePath);
        continue;
      }
      const sub = normalizeFolderPath(item.subfolder);
      const targetFolder = normalizeFolderPath(
        [project.folderPath, sub].filter((s) => s.length > 0).join("/"),
      );
      try {
        const nextPath = await this.repository.moveFile(file, targetFolder);
        moved.push(nextPath);
      } catch {
        skipped.push(item.sourcePath);
      }
    }

    if (moved.length > 0) {
      this.eventBus.emit("projects:changed", {
        count: this.indexer.getAllProjects().length,
      });
    }

    return { moved, skipped };
  }

  private generateUniqueProjectId(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateProjectId();
      if (!this.indexer.hasId(candidate)) {
        return candidate;
      }
    }
    return generateProjectId();
  }

  private async resolveTemplateBody(
    templateId: string,
    settings: ProjectForgeSettings,
  ): Promise<string> {
    if (templateId === "custom" && settings.customTemplatePath.length > 0) {
      const templateFile = this.repository.getFileByPath(
        settings.customTemplatePath,
      );
      if (templateFile) {
        const raw = await this.repository.readContent(templateFile);
        return stripLeadingFrontmatter(raw);
      }
    }
    return getBuiltInTemplate(templateId).body;
  }
}

function normalizeOptionalDate(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!isValidIsoDate(trimmed)) {
    throw new Error(`${label} must be a valid YYYY-MM-DD date.`);
  }
  return trimmed;
}

function normalizeTags(tags: readonly string[]): string[] {
  const joined = tags.join(",");
  return parseOptionList(joined).map((tag) => tag.replace(/^#+/, ""));
}

function normalizeForNameMatch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractMatchTokens(projectName: string): string[] {
  return normalizeForNameMatch(projectName)
    .split(/\s+/)
    .filter((token) => token.length >= 3);
}

function mapCategoryToSubfolder(category: string): string {
  switch (category) {
    case "meeting":
      return "meetings";
    case "analysis":
      return "analysis";
    case "research":
      return "references";
    case "documentation":
      return "documentation";
    default:
      return "";
  }
}
