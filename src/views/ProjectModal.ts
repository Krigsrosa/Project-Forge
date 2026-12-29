import { Modal, Notice, Setting, type App } from "obsidian";
import { BUILTIN_PROJECT_TEMPLATES } from "../core/templates";
import type ProjectForgePlugin from "../main";
import type { ProjectRecord } from "../models/types";
import { parseOptionList } from "../utils/validation";

interface ProjectModalFormState {
  name: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  startDate: string;
  endDate: string;
  progressText: string;
  owner: string;
  tagsText: string;
  folderPath: string;
  templateId: string;
  openDashboardAfterCreate: boolean;
}

export interface ProjectModalOptions {
  /**
   * When provided, opens in Edit mode for the given project instead of Create mode.
   */
  existingProject?: ProjectRecord;
  /**
   * Optional callback invoked with the created or updated project record.
   */
  onSaved?: (project: ProjectRecord) => void;
}

/**
 * Modal dialog serving both as the **New Project Wizard** (with free-choice
 * vault location and template selection) and the **Edit Project** dialog.
 */
export class ProjectModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: ProjectModalOptions;
  private readonly isEditMode: boolean;
  private state: ProjectModalFormState;
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: ProjectModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingProject !== undefined;

    const existing = options.existingProject;
    const { settings } = plugin;

    this.state = existing
      ? {
          name: existing.name,
          description: existing.description,
          category: existing.category,
          status: existing.status,
          priority: existing.priority,
          startDate: existing.startDate ?? "",
          endDate: existing.endDate ?? "",
          progressText:
            existing.progress !== null ? String(existing.progress) : "",
          owner: existing.owner,
          tagsText: existing.tags.join(", "),
          folderPath: existing.folderPath,
          templateId: settings.defaultTemplateId,
          openDashboardAfterCreate: false,
        }
      : {
          name: "",
          description: "",
          category: "",
          status: settings.defaultStatus,
          priority: settings.defaultPriority,
          startDate: "",
          endDate: "",
          progressText: "",
          owner: "",
          tagsText: settings.projectTypeValue,
          folderPath: settings.defaultProjectFolder,
          templateId: settings.defaultTemplateId,
          openDashboardAfterCreate: true,
        };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit project" : "New Project Wizard",
      cls: "project-forge-modal-title",
    });

    if (this.isEditMode && this.options.existingProject) {
      contentEl.createEl("p", {
        text: `Updating ${this.options.existingProject.filePath} — unrelated YAML properties and note content will be preserved.`,
        cls: "project-forge-hint",
      });
    } else {
      contentEl.createEl("p", {
        text: "Create a Markdown-first project note in any vault folder you choose.",
        cls: "project-forge-hint",
      });
    }

    this.errorEl = contentEl.createDiv({
      cls: "project-forge-error-banner is-hidden",
      attr: { role: "alert" },
    });

    this.renderCoreFields(contentEl);
    if (!this.isEditMode) {
      this.renderLocationAndTemplateFields(contentEl);
    }
    this.renderActionButtons(contentEl);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderCoreFields(containerEl: HTMLElement): void {
    const { settings } = this.plugin;

    new Setting(containerEl)
      .setName("Project name")
      .setDesc("Required. Used as the project display name and note title.")
      .addText((text) => {
        text
          .setPlaceholder("Website Redesign")
          .setValue(this.state.name)
          .onChange((value) => {
            this.state.name = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    new Setting(containerEl)
      .setName("Description")
      .setDesc("Brief summary of project goals or scope.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Short summary of what this project delivers...")
          .setValue(this.state.description)
          .onChange((value) => {
            this.state.description = value;
          }),
      );

    new Setting(containerEl)
      .setName("Category")
      .setDesc(
        settings.availableCategories.length > 0
          ? `Optional portfolio category (presets: ${settings.availableCategories.join(", ")}).`
          : "Optional portfolio category (e.g. Product, Research, Operations).",
      )
      .addText((text) => {
        text
          .setPlaceholder("Product")
          .setValue(this.state.category)
          .onChange((value) => {
            this.state.category = value;
          });
        if (settings.availableCategories.length > 0) {
          const listId = "pf-modal-category-datalist";
          const datalist = containerEl.createEl("datalist", {
            attr: { id: listId },
          });
          for (const cat of settings.availableCategories) {
            datalist.createEl("option", { attr: { value: cat } });
          }
          text.inputEl.setAttribute("list", listId);
        }
      });

    new Setting(containerEl).setName("Status").addDropdown((dropdown) => {
      const statuses = new Set<string>([
        ...settings.availableStatuses,
        this.state.status,
      ]);
      for (const status of statuses) {
        dropdown.addOption(status, status);
      }
      dropdown.setValue(this.state.status).onChange((value) => {
        this.state.status = value;
      });
    });

    new Setting(containerEl).setName("Priority").addDropdown((dropdown) => {
      const priorities = new Set<string>([
        ...settings.availablePriorities,
        this.state.priority,
      ]);
      for (const priority of priorities) {
        dropdown.addOption(priority, priority);
      }
      dropdown.setValue(this.state.priority).onChange((value) => {
        this.state.priority = value;
      });
    });

    new Setting(containerEl)
      .setName("Start date")
      .setDesc("Optional ISO date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.startDate).onChange((value) => {
          this.state.startDate = value;
        });
      });

    new Setting(containerEl)
      .setName("End date")
      .setDesc("Optional target completion date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.endDate).onChange((value) => {
          this.state.endDate = value;
        });
      });

    new Setting(containerEl)
      .setName("Progress (%)")
      .setDesc(
        "Optional manual override (0–100). Leave blank to derive from Markdown tasks.",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.max = "100";
        text
          .setPlaceholder("Auto")
          .setValue(this.state.progressText)
          .onChange((value) => {
            this.state.progressText = value;
          });
      });

    new Setting(containerEl)
      .setName("Owner")
      .setDesc("Optional lead, team, or [[Person]] link.")
      .addText((text) =>
        text
          .setPlaceholder("Alex")
          .setValue(this.state.owner)
          .onChange((value) => {
            this.state.owner = value;
          }),
      );

    new Setting(containerEl)
      .setName("Tags")
      .setDesc("Comma-separated tags (without #).")
      .addText((text) =>
        text
          .setPlaceholder("project, q1, design")
          .setValue(this.state.tagsText)
          .onChange((value) => {
            this.state.tagsText = value;
          }),
      );
  }

  private renderLocationAndTemplateFields(containerEl: HTMLElement): void {
    const folders = this.plugin.projectService.getAvailableFolders();

    let customFolderInput: HTMLInputElement | null = null;

    new Setting(containerEl)
      .setName("Existing folder")
      .setDesc("Pick an existing vault folder or enter a custom path below.")
      .addDropdown((dropdown) => {
        for (const folder of folders) {
          dropdown.addOption(folder, folder || "/ (Vault root)");
        }
        const initialValue = folders.includes(this.state.folderPath)
          ? this.state.folderPath
          : "";
        dropdown.setValue(initialValue).onChange((value) => {
          this.state.folderPath = value;
          if (customFolderInput) {
            customFolderInput.value = value;
          }
        });
      });

    new Setting(containerEl)
      .setName("Project location")
      .setDesc(
        "Vault-relative folder where the note will be created (empty = vault root). Missing folders are created automatically.",
      )
      .addText((text) => {
        customFolderInput = text.inputEl;
        text
          .setPlaceholder("Projects/2027")
          .setValue(this.state.folderPath)
          .onChange((value) => {
            this.state.folderPath = value;
          });
      });

    new Setting(containerEl)
      .setName("Project template")
      .setDesc("Starting Markdown outline for the new project note.")
      .addDropdown((dropdown) => {
        for (const tpl of BUILTIN_PROJECT_TEMPLATES) {
          dropdown.addOption(tpl.id, tpl.name);
        }
        if (this.plugin.settings.customTemplatePath.length > 0) {
          dropdown.addOption(
            "custom",
            `Custom (${this.plugin.settings.customTemplatePath})`,
          );
        }
        dropdown.setValue(this.state.templateId).onChange((value) => {
          this.state.templateId = value;
        });
      });

    new Setting(containerEl)
      .setName("Open Project Dashboard after creation")
      .addToggle((toggle) =>
        toggle
          .setValue(this.state.openDashboardAfterCreate)
          .onChange((value) => {
            this.state.openDashboardAfterCreate = value;
          }),
      );
  }

  private renderActionButtons(containerEl: HTMLElement): void {
    const footer = containerEl.createDiv({ cls: "project-forge-modal-footer" });

    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save changes" : "Create project",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit();
    });
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.setText(message);
    this.errorEl.removeClass("is-hidden");
  }

  private clearError(): void {
    if (!this.errorEl) return;
    this.errorEl.setText("");
    this.errorEl.addClass("is-hidden");
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) {
      return;
    }

    this.clearError();
    const progressRaw = this.state.progressText.trim();
    let progress: number | null = null;
    if (progressRaw.length > 0) {
      const parsed = Number(progressRaw);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        this.showError("Progress must be a number between 0 and 100.");
        return;
      }
      progress = Math.round(parsed);
    }

    const tags = parseOptionList(this.state.tagsText).map((tag) =>
      tag.replace(/^#+/, ""),
    );

    this.isSubmitting = true;
    try {
      let savedProject: ProjectRecord;
      if (this.isEditMode && this.options.existingProject) {
        savedProject = await this.plugin.projectService.updateProject(
          this.options.existingProject.id,
          {
            name: this.state.name,
            description: this.state.description,
            category: this.state.category,
            status: this.state.status,
            priority: this.state.priority,
            startDate: this.state.startDate || null,
            endDate: this.state.endDate || null,
            progress,
            owner: this.state.owner,
            tags,
          },
        );
        new Notice(`Updated project "${savedProject.name}".`);
      } else {
        savedProject = await this.plugin.projectService.createProject({
          name: this.state.name,
          description: this.state.description,
          category: this.state.category,
          status: this.state.status,
          priority: this.state.priority,
          startDate: this.state.startDate || null,
          endDate: this.state.endDate || null,
          progress,
          owner: this.state.owner,
          tags,
          folderPath: this.state.folderPath,
          templateId: this.state.templateId,
        });
        new Notice(`Created project "${savedProject.name}".`);

        if (this.state.openDashboardAfterCreate) {
          await this.plugin.openProjectDashboard(savedProject.id);
        }

        this.plugin.promptMoveRelatedNotesIfAny(savedProject);
      }

      this.options.onSaved?.(savedProject);
      this.close();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to save project.";
      this.showError(message);
    } finally {
      this.isSubmitting = false;
    }
  }
}
