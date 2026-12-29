import type { ProjectIndexer } from "../core/ProjectIndexer";
import type {
  CreateExternalLinkInput,
  ExternalLinkKind,
  ExternalLinkRecord,
  ExternalProviderId,
  UpdateExternalLinkInput,
} from "../models/types";
import type { MarkdownRepository } from "../storage/MarkdownRepository";
import { generateExternalLinkId } from "../utils/identifiers";
import {
  deleteExternalLinkFromMarkdown,
  detectProviderFromUrl,
  extractExternalRefFromUrl,
  suggestKindFromUrl,
  upsertExternalLinkInMarkdown,
  validateAndSanitizeExternalUrl,
} from "./ExternalLinkParser";

export interface ExternalLinkFilter {
  search?: string;
  projectId?: string;
  kind?: ExternalLinkKind | "all";
  provider?: ExternalProviderId | "all";
}

/**
 * Generic, offline-first External Link Manager persisting URLs, cloud folders,
 * external documents, and external project references directly in Markdown
 * (`## External Links` / `## Documents`) with URL safety and zero credentials.
 */
export class ExternalLinkService {
  private readonly markdownRepo: MarkdownRepository;
  private readonly indexer: ProjectIndexer;

  constructor(markdownRepo: MarkdownRepository, indexer: ProjectIndexer) {
    this.markdownRepo = markdownRepo;
    this.indexer = indexer;
  }

  getLinksForProject(projectId: string): ExternalLinkRecord[] {
    return this.indexer.getExternalLinksByProjectId(projectId);
  }

  getAllLinks(filter: ExternalLinkFilter = {}): ExternalLinkRecord[] {
    const all =
      filter.projectId && filter.projectId !== "all"
        ? this.indexer.getExternalLinksByProjectId(filter.projectId)
        : this.indexer.getAllExternalLinks();

    const search = filter.search?.trim().toLowerCase() ?? "";
    const kind = filter.kind && filter.kind !== "all" ? filter.kind : null;
    const provider =
      filter.provider && filter.provider !== "all" ? filter.provider : null;

    return all.filter((link) => {
      if (kind && link.kind !== kind) return false;
      if (provider && link.provider !== provider) return false;
      if (search) {
        const haystack = [
          link.label,
          link.url,
          link.externalRef,
          link.notes,
          link.provider,
          link.kind,
          link.id,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
  }

  async createLink(
    projectId: string,
    input: CreateExternalLinkInput,
  ): Promise<ExternalLinkRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const urlCheck = validateAndSanitizeExternalUrl(input.url);
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error ?? "Invalid external URL.");
    }

    const label = input.label.trim() || urlCheck.url;
    const provider = input.provider ?? detectProviderFromUrl(urlCheck.url);
    const kind = input.kind ?? suggestKindFromUrl(urlCheck.url, provider);
    const externalRef =
      input.externalRef?.trim() ||
      extractExternalRefFromUrl(urlCheck.url, provider);

    const existing = this.indexer.getExternalLinksByProjectId(project.id);
    const id = this.generateUniqueId(existing);

    const record: Omit<ExternalLinkRecord, "lineIndex" | "hasExplicitId"> = {
      id,
      projectId: project.id,
      label,
      url: urlCheck.url,
      kind,
      provider,
      externalRef,
      notes: input.notes?.trim() ?? "",
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertExternalLinkInMarkdown(content, record),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getExternalLinksByProjectId(project.id)
      .find((l) => l.id === id);
    if (!indexed) {
      throw new Error(
        "External link was written to Markdown but could not be indexed.",
      );
    }
    return indexed;
  }

  async updateLink(
    projectId: string,
    linkId: string,
    updates: UpdateExternalLinkInput,
  ): Promise<ExternalLinkRecord> {
    const { project, file } = this.requireProjectFile(projectId);
    const existingList = this.indexer.getExternalLinksByProjectId(project.id);
    const existing = existingList.find((l) => l.id === linkId);
    if (!existing) {
      throw new Error(`External link "${linkId}" not found.`);
    }

    let url = existing.url;
    if (updates.url !== undefined) {
      const urlCheck = validateAndSanitizeExternalUrl(updates.url);
      if (!urlCheck.valid) {
        throw new Error(urlCheck.error ?? "Invalid external URL.");
      }
      url = urlCheck.url;
    }

    const persistentId = existing.hasExplicitId
      ? existing.id
      : this.generateUniqueId(existingList);
    const provider = updates.provider ?? existing.provider;
    const kind = updates.kind ?? existing.kind;
    const label =
      updates.label !== undefined
        ? updates.label.trim() || url
        : existing.label;

    const next: Omit<ExternalLinkRecord, "lineIndex" | "hasExplicitId"> = {
      id: persistentId,
      projectId: project.id,
      label,
      url,
      kind,
      provider,
      externalRef:
        updates.externalRef !== undefined
          ? updates.externalRef.trim()
          : existing.externalRef,
      notes:
        updates.notes !== undefined ? updates.notes.trim() : existing.notes,
    };

    const updated = await this.markdownRepo.processMarkdown(file, (content) =>
      upsertExternalLinkInMarkdown(content, next, existing.lineIndex),
    );
    await this.indexer.indexFileContent(file, updated);

    const indexed = this.indexer
      .getExternalLinksByProjectId(project.id)
      .find((l) => l.id === persistentId);
    if (!indexed) {
      throw new Error("Updated external link could not be indexed.");
    }
    return indexed;
  }

  async deleteLink(projectId: string, linkId: string): Promise<boolean> {
    const { project, file } = this.requireProjectFile(projectId);
    const existing = this.indexer
      .getExternalLinksByProjectId(project.id)
      .find((l) => l.id === linkId);
    if (!existing) return false;

    let deleted = false;
    const updated = await this.markdownRepo.processMarkdown(file, (content) => {
      const res = deleteExternalLinkFromMarkdown(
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

  private generateUniqueId(existing: readonly ExternalLinkRecord[]): string {
    const used = new Set(existing.map((l) => l.id));
    for (let i = 0; i < 20; i++) {
      const candidate = generateExternalLinkId();
      if (!used.has(candidate)) return candidate;
    }
    return generateExternalLinkId();
  }
}
