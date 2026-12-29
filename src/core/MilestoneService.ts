import type {
  CreateMilestoneInput,
  MilestoneFilter,
  MilestoneRecord,
  MilestoneStatus,
  UpdateMilestoneInput,
} from "../models/types";
import type { MarkdownRepository } from "../storage/MarkdownRepository";
import { formatLocalDateToIso, isValidIsoDate } from "../utils/dates";
import { generateMilestoneId } from "../utils/identifiers";
import { normalizeNotePathList } from "./MarkdownSectionUtils";
import type { ProjectIndexer } from "./ProjectIndexer";
import {
  deleteMilestoneFromMarkdown,
  filterAndSortMilestones,
  upsertMilestoneInMarkdown,
} from "./TaskMilestoneParser";

/**
 * Core application service for creating, editing, achieving, deleting, and
 * querying project milestones stored in Markdown under `## Milestones`.
 */
export class MilestoneService {
  private readonly markdownRepo: MarkdownRepository;
  private readonly indexer: ProjectIndexer;

  constructor(markdownRepo: MarkdownRepository, indexer: ProjectIndexer) {
    this.markdownRepo = markdownRepo;
    this.indexer = indexer;
  }

  getMilestonesForProject(
    projectId: string,
    filter: MilestoneFilter = {},
  ): MilestoneRecord[] {
    return filterAndSortMilestones(
      this.indexer.getMilestonesByProjectId(projectId),
      { ...filter, projectId },
    );
  }

  getMilestonesByProject(projectId: string): MilestoneRecord[] {
    return this.getMilestonesForProject(projectId);
  }

  getAllMilestones(filter: MilestoneFilter = {}): MilestoneRecord[] {
    return filterAndSortMilestones(this.indexer.getAllMilestones(), filter);
  }

  async createMilestone(
    projectId: string,
    input: CreateMilestoneInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<MilestoneRecord> {
    const { project, file } = this.requireProjectFile(projectId);

    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Milestone title is required.");
    }

    const plannedDate = normalizeDate(input.plannedDate, "Planned date");
    const status: MilestoneStatus = input.status ?? "planned";
    const actualDate =
      status === "achieved"
        ? (normalizeDate(input.actualDate, "Actual date") ?? todayIso)
        : normalizeDate(input.actualDate, "Actual date");

    const existing = this.indexer.getMilestonesByProjectId(project.id);
    const id = this.generateUniqueMilestoneId(existing);

    const nextMilestone: Omit<MilestoneRecord, "lineIndex" | "hasExplicitId"> =
      {
        id,
        projectId: project.id,
        title,
        status,
        plannedDate,
        actualDate,
        deliverables: normalizeDeliverables(input.deliverables ?? []),
        relatedNotes: normalizeNotes(input.relatedNotes ?? []),
      };

    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) => upsertMilestoneInMarkdown(content, nextMilestone),
    );

    await this.indexer.indexFileContent(file, updatedMarkdown);
    const indexed = this.indexer
      .getMilestonesByProjectId(project.id)
      .find((m) => m.id === id);
    if (!indexed) {
      throw new Error(
        "Milestone was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async updateMilestone(
    projectId: string,
    milestoneId: string,
    updates: UpdateMilestoneInput,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<MilestoneRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getMilestonesByProjectId(project.id);
    const existing = existingList.find((m) => m.id === milestoneId);

    if (!existing) {
      throw new Error(
        `Milestone "${milestoneId}" not found in project "${project.name}".`,
      );
    }

    const title =
      updates.title !== undefined ? updates.title.trim() : existing.title;
    if (title.length === 0) {
      throw new Error("Milestone title cannot be empty.");
    }

    const plannedDate =
      updates.plannedDate !== undefined
        ? normalizeDate(updates.plannedDate, "Planned date")
        : existing.plannedDate;

    const status: MilestoneStatus = updates.status ?? existing.status;

    let actualDate: string | null;
    if (updates.actualDate !== undefined) {
      actualDate = normalizeDate(updates.actualDate, "Actual date");
    } else if (status === "achieved" && existing.status !== "achieved") {
      actualDate = existing.actualDate ?? todayIso;
    } else if (status !== "achieved" && existing.status === "achieved") {
      actualDate = null;
    } else {
      actualDate = existing.actualDate;
    }

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueMilestoneId(existingList);

    const nextMilestone: Omit<MilestoneRecord, "lineIndex" | "hasExplicitId"> =
      {
        id: persistentId,
        projectId: project.id,
        title,
        status,
        plannedDate,
        actualDate,
        deliverables:
          updates.deliverables !== undefined
            ? normalizeDeliverables(updates.deliverables)
            : existing.deliverables,
        relatedNotes:
          updates.relatedNotes !== undefined
            ? normalizeNotes(updates.relatedNotes)
            : existing.relatedNotes,
      };

    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) =>
        upsertMilestoneInMarkdown(content, nextMilestone, existing.lineIndex),
    );

    await this.indexer.indexFileContent(file, updatedMarkdown);
    const indexed = this.indexer
      .getMilestonesByProjectId(project.id)
      .find((m) => m.id === persistentId);
    if (!indexed) {
      throw new Error(
        "Milestone was updated in Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async setMilestoneStatus(
    projectId: string,
    milestoneId: string,
    status: MilestoneStatus,
    todayIso: string = formatLocalDateToIso(new Date()),
  ): Promise<MilestoneRecord> {
    return this.updateMilestone(projectId, milestoneId, { status }, todayIso);
  }

  async deleteMilestone(
    projectId: string,
    milestoneId: string,
  ): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getMilestonesByProjectId(project.id)
      .find((m) => m.id === milestoneId);
    if (!existing) {
      return false;
    }

    let wasDeleted = false;
    const updatedMarkdown = await this.markdownRepo.processMarkdown(
      file,
      (content) => {
        const result = deleteMilestoneFromMarkdown(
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

  private generateUniqueMilestoneId(
    existing: readonly MilestoneRecord[],
  ): string {
    const used = new Set(existing.map((m) => m.id));
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateMilestoneId();
      if (!used.has(candidate)) {
        return candidate;
      }
    }
    return generateMilestoneId();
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

function normalizeDeliverables(deliverables: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of deliverables) {
    const cleaned = raw.trim();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function normalizeNotes(notes: readonly string[]): string[] {
  return normalizeNotePathList(notes);
}
