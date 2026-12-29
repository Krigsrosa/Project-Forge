import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import { KNOWLEDGE_CATEGORIES, type KnowledgeCategory } from "../models/types";

export interface LinkNoteModalOptions {
  projectId?: string;
  defaultCategory?: KnowledgeCategory;
  onLinked?: () => void;
}

/**
 * Search-based & manual modal for associating any existing Obsidian note with
 * a project without modifying the target note unless the user explicitly opts in.
 */
export class LinkNoteModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: LinkNoteModalOptions;

  private projectId: string;
  private category: KnowledgeCategory;
  private stampTargetMetadata = false;
  private searchQuery = "";
  private resultsEl: HTMLElement | null = null;
  private searchSequence = 0;
  private isOpen = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: LinkNoteModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;

    const projects = plugin.projectService.getProjects();
    this.projectId = options.projectId ?? projects[0]?.id ?? "";
    this.category = options.defaultCategory ?? "general";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: "Link existing note to project",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before linking notes.",
        cls: "project-forge-body",
      });
      return;
    }

    if (!this.options.projectId) {
      new Setting(contentEl).setName("Project").addDropdown((dropdown) => {
        for (const proj of projects) {
          dropdown.addOption(proj.id, proj.name);
        }
        dropdown.setValue(this.projectId).onChange((value) => {
          this.projectId = value;
          void this.renderCandidates();
        });
      });
    }

    new Setting(contentEl)
      .setName("Note category")
      .setDesc("Classifies the link inside the project Knowledge Hub.")
      .addDropdown((dropdown) => {
        for (const cat of KNOWLEDGE_CATEGORIES) {
          dropdown.addOption(cat, cat);
        }
        dropdown.setValue(this.category).onChange((value) => {
          this.category = value as KnowledgeCategory;
        });
      });

    new Setting(contentEl)
      .setName("Also add project_id to linked note YAML (optional)")
      .setDesc(
        "Off by default so existing notes remain untouched. Turn on only if you want Project Forge to write `project_id` into the linked note's frontmatter.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.stampTargetMetadata).onChange((value) => {
          this.stampTargetMetadata = value;
        }),
      );

    const searchInput = contentEl.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search vault notes by title or path...",
        "aria-label": "Search notes to link",
      },
    });
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      void this.renderCandidates();
    });

    this.resultsEl = contentEl.createDiv({
      cls: "project-forge-link-results",
      attr: { role: "list" },
    });

    this.isOpen = true;
    void this.renderCandidates();
  }

  onClose(): void {
    this.isOpen = false;
    this.searchSequence += 1;
    this.contentEl.empty();
  }

  private async renderCandidates(): Promise<void> {
    const listEl = this.resultsEl;
    if (!listEl || !this.projectId) return;
    const seq = ++this.searchSequence;

    const candidates = await this.plugin.knowledgeService.searchLinkableNotes(
      this.projectId,
      this.searchQuery,
    );

    if (!this.isOpen || seq !== this.searchSequence) {
      return;
    }

    listEl.empty();

    if (candidates.length === 0) {
      listEl.createDiv({
        text: "No matching notes found in the vault.",
        cls: "project-forge-hint",
      });
      return;
    }

    for (const candidate of candidates.slice(0, 40)) {
      const row = listEl.createDiv({
        cls: "project-forge-item-row",
        attr: { role: "listitem" },
      });

      const info = row.createDiv({ cls: "project-forge-item-content" });
      info.createDiv({
        text: candidate.basename,
        cls: "project-forge-item-title",
      });
      info.createDiv({
        text: candidate.filePath,
        cls: "project-forge-item-desc",
      });

      const actions = row.createDiv({ cls: "project-forge-item-actions" });
      if (candidate.alreadyLinked) {
        actions.createSpan({
          text: "Linked",
          cls: "project-forge-badge",
        });
      } else {
        const linkBtn = actions.createEl("button", {
          text: "Link",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        linkBtn.addEventListener("click", () => {
          void this.handleLink(candidate.filePath, candidate.basename);
        });
      }
    }
  }

  private async handleLink(filePath: string, basename: string): Promise<void> {
    try {
      await this.plugin.knowledgeService.linkNoteToProject(
        this.projectId,
        filePath,
        this.category,
        this.stampTargetMetadata,
      );
      new Notice(`Linked "${basename}" to project.`);
      this.options.onLinked?.();
      this.close();
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Unable to link note.",
      );
    }
  }
}
