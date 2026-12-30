import { type App, Modal, Notice, Setting, TFile } from "obsidian";
import {
  detectGalleryItemKind,
  getFileExtensionLabel,
} from "../core/GalleryParser";
import type ProjectForgePlugin from "../main";
import type { GalleryItemKind } from "../models/types";

export interface GalleryModalOptions {
  projectId?: string;
  onSaved?: () => void;
}

/**
 * Native Obsidian modal to link existing vault figures/documents or upload new
 * files directly into the project's `references/` or `documentation/` folder
 * and register them under `## Gallery`.
 */
export class GalleryModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: GalleryModalOptions;

  private projectId: string;
  private searchQuery = "";
  private kindFilter: "all" | GalleryItemKind = "all";
  private caption = "";
  private resultsEl: HTMLElement | null = null;
  private isOpen = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: GalleryModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.projectId =
      options.projectId ?? plugin.projectService.getProjects()[0]?.id ?? "";
  }

  onOpen(): void {
    this.isOpen = true;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before adding items to a gallery.",
      });
      return;
    }

    if (!this.projectId || !projects.some((p) => p.id === this.projectId)) {
      this.projectId = projects[0]!.id;
    }

    contentEl.createEl("h2", { text: "Add figure or document to gallery" });
    contentEl.createEl("p", {
      cls: "project-forge-modal-desc",
      text: "Link any existing image or document from your vault, or upload files directly into this project's folder. Stored under ## Gallery.",
    });

    if (projects.length > 1) {
      new Setting(contentEl).setName("Project").addDropdown((dd) => {
        for (const p of projects) {
          dd.addOption(p.id, p.name);
        }
        dd.setValue(this.projectId).onChange((val) => {
          this.projectId = val;
          this.renderVaultCandidates();
        });
      });
    }

    new Setting(contentEl)
      .setName("Caption (optional)")
      .setDesc("Short description shown beneath the figure or document.")
      .addText((text) =>
        text
          .setPlaceholder("e.g. Microstructure Batch B (500x) or Final Spec PDF")
          .setValue(this.caption)
          .onChange((val) => {
            this.caption = val;
          }),
      );

    // Upload section
    const uploadSection = contentEl.createDiv({
      cls: "project-forge-gallery-upload-box",
    });
    uploadSection.createEl("div", {
      text: "Upload from computer",
      cls: "project-forge-field-label",
    });
    const fileInput = uploadSection.createEl("input", {
      attr: {
        type: "file",
        multiple: "true",
        accept:
          ".png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,.avif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.zip",
        "aria-label": "Upload figures or documents to project gallery",
      },
    });
    fileInput.addEventListener("change", () => {
      void this.handleUpload(fileInput);
    });

    // Vault file picker section
    const pickerHeader = contentEl.createDiv({
      cls: "project-forge-toolbar project-forge-gallery-picker-bar",
    });
    const searchInput = pickerHeader.createEl("input", {
      type: "search",
      cls: "project-forge-full-width",
      attr: {
        placeholder: "Search vault images, PDFs, documents...",
        "aria-label": "Search vault files",
      },
    });
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      this.renderVaultCandidates();
    });

    const filterSelect = pickerHeader.createEl("select", {
      attr: { "aria-label": "Filter vault files by type" },
    });
    filterSelect.createEl("option", { value: "all", text: "All files" });
    filterSelect.createEl("option", { value: "image", text: "Figures" });
    filterSelect.createEl("option", { value: "document", text: "Documents" });
    filterSelect.addEventListener("change", () => {
      this.kindFilter = filterSelect.value as "all" | GalleryItemKind;
      this.renderVaultCandidates();
    });

    this.resultsEl = contentEl.createDiv({
      cls: "project-forge-link-results",
      attr: { role: "list" },
    });

    this.renderVaultCandidates();
  }

  onClose(): void {
    this.isOpen = false;
    this.contentEl.empty();
  }

  private renderVaultCandidates(): void {
    const listEl = this.resultsEl;
    if (!listEl || !this.isOpen) return;
    listEl.empty();

    const existingPaths = new Set(
      this.plugin.knowledgeService
        .getUnifiedGallery(this.projectId)
        .map((item) => item.filePath.toLowerCase()),
    );

    const query = this.searchQuery.trim().toLowerCase();
    const candidates = this.app.vault
      .getFiles()
      .filter((file) => {
        const kind = detectGalleryItemKind(file.path);
        if (this.kindFilter !== "all" && kind !== this.kindFilter) {
          return false;
        }
        if (query.length > 0) {
          return (
            file.name.toLowerCase().includes(query) ||
            file.path.toLowerCase().includes(query)
          );
        }
        // When search is empty, prefer non-markdown attachments & images first
        return kind === "image" || file.extension.toLowerCase() !== "md";
      })
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, 50);

    if (candidates.length === 0) {
      listEl.createDiv({
        text: "No matching images or documents found in the vault.",
        cls: "project-forge-hint",
      });
      return;
    }

    for (const file of candidates) {
      const kind = detectGalleryItemKind(file.path);
      const row = listEl.createDiv({
        cls: "project-forge-item-row",
        attr: { role: "listitem" },
      });

      const info = row.createDiv({ cls: "project-forge-item-content" });
      info.createDiv({
        text: `${kind === "image" ? "🖼️" : "📄"} ${file.name} (${getFileExtensionLabel(file.path)})`,
        cls: "project-forge-item-title",
      });
      info.createDiv({
        text: file.path,
        cls: "project-forge-item-desc",
      });

      const actions = row.createDiv({ cls: "project-forge-item-actions" });
      if (existingPaths.has(file.path.toLowerCase())) {
        actions.createSpan({ text: "In gallery", cls: "project-forge-badge" });
      } else {
        const addBtn = actions.createEl("button", {
          text: "Add",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        addBtn.addEventListener("click", () => {
          void this.linkExistingFile(file);
        });
      }
    }
  }

  private async linkExistingFile(file: TFile): Promise<void> {
    try {
      await this.plugin.knowledgeService.addGalleryItem(this.projectId, {
        filePath: file.path,
        kind: detectGalleryItemKind(file.path),
        caption: this.caption,
      });
      new Notice(`Added "${file.name}" to project gallery.`);
      this.options.onSaved?.();
      this.renderVaultCandidates();
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Failed to add gallery item.",
      );
    }
  }

  private async handleUpload(input: HTMLInputElement): Promise<void> {
    const files = input.files;
    if (!files || files.length === 0) return;

    try {
      let addedCount = 0;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file) continue;
        const kind = detectGalleryItemKind(file.name);
        const targetSubfolder =
          kind === "image" ? "references" : "documentation";
        const buffer = await file.arrayBuffer();
        const savedPath =
          await this.plugin.knowledgeService.saveAttachmentToProjectFolder(
            this.projectId,
            file.name,
            buffer,
            targetSubfolder,
          );
        await this.plugin.knowledgeService.addGalleryItem(this.projectId, {
          filePath: savedPath,
          kind,
          caption: files.length === 1 ? this.caption : "",
        });
        addedCount += 1;
      }
      new Notice(`Uploaded and linked ${addedCount} file(s) to gallery.`);
      this.options.onSaved?.();
      if (this.isOpen) {
        this.close();
      }
    } catch (error) {
      new Notice(
        error instanceof Error
          ? error.message
          : "Unable to upload file to project gallery.",
      );
    }
  }
}
