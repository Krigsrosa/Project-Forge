import { Modal, Notice, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import type { ProjectRecord, RelatedUnfiledNote } from "../models/types";

export interface MoveRelatedNotesModalOptions {
  project: ProjectRecord;
  candidates: RelatedUnfiledNote[];
  onDone?: (movedCount: number) => void;
}

/**
 * Prompts the user when vault notes outside the project folder appear linked to
 * a project by name, metadata, or wikilinks, allowing selective, non-destructive
 * moving into the project folder or its auxiliary subfolders.
 */
export class MoveRelatedNotesModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: MoveRelatedNotesModalOptions;
  private readonly selected = new Set<string>();
  private readonly subfolderByPath = new Map<string, string>();
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: MoveRelatedNotesModalOptions,
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;

    for (const item of options.candidates) {
      this.selected.add(item.filePath);
      this.subfolderByPath.set(item.filePath, item.suggestedSubfolder);
    }
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: "Move related notes to project folder?",
      cls: "project-forge-modal-title",
    });

    const folderLabel = this.options.project.folderPath || "vault root";
    contentEl.createEl("p", {
      text: `Found ${this.options.candidates.length} note(s) in your vault that appear related to "${this.options.project.name}". Select which notes to move into "${folderLabel}" (internal wikilinks will be updated automatically).`,
      cls: "project-forge-hint",
    });

    const list = contentEl.createDiv({ cls: "project-forge-move-list" });
    const subfolderOptions = [
      { value: "", label: "Project root" },
      ...this.plugin.settings.projectSubfolders.map((sub) => ({
        value: sub,
        label: sub,
      })),
    ];

    for (const item of this.options.candidates) {
      const row = list.createDiv({ cls: "project-forge-move-row" });

      const checkbox = row.createEl("input", {
        attr: {
          type: "checkbox",
          "aria-label": `Move ${item.filePath}`,
        },
      });
      checkbox.checked = this.selected.has(item.filePath);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          this.selected.add(item.filePath);
        } else {
          this.selected.delete(item.filePath);
        }
      });

      const info = row.createDiv({ cls: "project-forge-move-info" });
      info.createDiv({
        text: item.basename,
        cls: "project-forge-move-title",
      });
      info.createDiv({
        text: `${item.filePath} · matched by ${item.matchReasons.join(", ")}`,
        cls: "project-forge-hint",
      });

      const subSelect = row.createEl("select", {
        cls: "dropdown",
        attr: { "aria-label": `Destination folder for ${item.basename}` },
      });
      const currentSub = this.subfolderByPath.get(item.filePath) ?? "";
      for (const opt of subfolderOptions) {
        const optEl = subSelect.createEl("option", {
          value: opt.value,
          text: opt.label,
        });
        if (opt.value === currentSub) {
          optEl.selected = true;
        }
      }
      subSelect.addEventListener("change", () => {
        this.subfolderByPath.set(item.filePath, subSelect.value);
      });
    }

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const skipBtn = footer.createEl("button", {
      text: "Keep in current folders",
      attr: { type: "button" },
    });
    skipBtn.addEventListener("click", () => {
      this.options.onDone?.(0);
      this.close();
    });

    const moveBtn = footer.createEl("button", {
      text: "Move selected notes",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    moveBtn.addEventListener("click", () => {
      void this.handleMove();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async handleMove(): Promise<void> {
    if (this.isSubmitting) return;
    const moves = [...this.selected].map((sourcePath) => ({
      sourcePath,
      subfolder: this.subfolderByPath.get(sourcePath) ?? "",
    }));

    if (moves.length === 0) {
      this.options.onDone?.(0);
      this.close();
      return;
    }

    this.isSubmitting = true;
    try {
      const result = await this.plugin.projectService.moveNotesToProjectFolder(
        this.options.project.id,
        moves,
      );
      if (result.moved.length > 0) {
        new Notice(
          `Moved ${result.moved.length} note(s) into "${this.options.project.name}".`,
        );
      }
      if (result.skipped.length > 0) {
        new Notice(
          `Skipped ${result.skipped.length} note(s) (destination file already exists).`,
        );
      }
      this.options.onDone?.(result.moved.length);
      this.close();
    } catch (error) {
      new Notice(
        error instanceof Error
          ? error.message
          : "Unable to move related notes.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
