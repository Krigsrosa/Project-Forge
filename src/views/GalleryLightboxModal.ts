import { type App, Modal, TFile } from "obsidian";
import type ProjectForgePlugin from "../main";
import type { UnifiedGalleryItem } from "../models/types";

/**
 * Clean lightbox preview modal for viewing project gallery images at full
 * width with caption, source badges, and a 1-click "Open in Obsidian" action.
 */
export class GalleryLightboxModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly projectId: string;
  private readonly item: UnifiedGalleryItem;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    projectId: string,
    item: UnifiedGalleryItem,
  ) {
    super(app);
    this.plugin = plugin;
    this.projectId = projectId;
    this.item = item;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal", "project-forge-lightbox-modal");

    contentEl.createEl("h2", {
      text: this.item.caption || this.item.fileName,
    });

    const file = this.app.vault.getAbstractFileByPath(this.item.filePath);
    if (file instanceof TFile) {
      const resourceUrl = this.app.vault.getResourcePath(file);
      const imgWrap = contentEl.createDiv({
        cls: "project-forge-lightbox-img-wrap",
      });
      imgWrap.createEl("img", {
        cls: "project-forge-lightbox-img",
        attr: {
          src: resourceUrl,
          alt: this.item.caption || this.item.fileName,
        },
      });
    } else {
      contentEl.createDiv({
        text: `File not found in vault: ${this.item.filePath}`,
        cls: "project-forge-hint",
      });
    }

    const meta = contentEl.createDiv({ cls: "project-forge-lightbox-meta" });
    meta.createDiv({
      text: this.item.filePath,
      cls: "project-forge-muted",
    });

    const badges = meta.createDiv({ cls: "project-forge-badge-group" });
    for (const src of this.item.sources) {
      badges.createSpan({
        text: src.label,
        cls: `project-forge-badge project-forge-gallery-source-${src.kind}`,
      });
    }

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const openBtn = footer.createEl("button", {
      text: "Open in Obsidian",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    openBtn.addEventListener("click", () => {
      void this.plugin.knowledgeService.openNote(
        this.item.filePath,
        this.projectId,
        true,
      );
      this.close();
    });

    const closeBtn = footer.createEl("button", {
      text: "Close",
      attr: { type: "button" },
    });
    closeBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
