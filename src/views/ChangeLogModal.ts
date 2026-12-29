import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  CHANGE_LOG_CATEGORIES,
  type ChangeLogCategory,
  type ChangeLogEntry,
} from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export interface ChangeLogModalOptions {
  projectId?: string;
  onSaved?: (entry: ChangeLogEntry) => void;
}

export class ChangeLogModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: ChangeLogModalOptions;

  private projectId: string;
  private date: string;
  private category: ChangeLogCategory = "scope";
  private summary = "";
  private impact = "";
  private author = "";
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: ChangeLogModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;

    const projects = plugin.projectService.getProjects();
    this.projectId = options.projectId ?? projects[0]?.id ?? "";
    this.date = formatLocalDateToIso(new Date());
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: "Record change log entry",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before recording changes.",
        cls: "project-forge-body",
      });
      return;
    }

    new Setting(contentEl).setName("Project").addDropdown((dd) => {
      for (const p of projects) {
        dd.addOption(p.id, p.name);
      }
      dd.setValue(this.projectId).onChange((v) => {
        this.projectId = v;
      });
    });

    new Setting(contentEl).setName("Date").addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.date).onChange((v) => {
        this.date = v;
      });
    });

    new Setting(contentEl).setName("Category").addDropdown((dd) => {
      for (const cat of CHANGE_LOG_CATEGORIES) {
        dd.addOption(cat, cat);
      }
      dd.setValue(this.category).onChange((v) => {
        this.category = v as ChangeLogCategory;
      });
    });

    new Setting(contentEl)
      .setName("Change summary")
      .setDesc("Required description of what changed.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Added offline export workflow to Phase 2 scope")
          .setValue(this.summary)
          .onChange((v) => {
            this.summary = v;
          }),
      );

    new Setting(contentEl)
      .setName("Impact")
      .setDesc("Optional schedule, effort, or risk impact.")
      .addText((text) =>
        text
          .setPlaceholder("+1 week schedule, +16h effort")
          .setValue(this.impact)
          .onChange((v) => {
            this.impact = v;
          }),
      );

    new Setting(contentEl).setName("Author").addText((text) =>
      text
        .setPlaceholder("Alex")
        .setValue(this.author)
        .onChange((v) => {
          this.author = v;
        }),
    );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: "Record change",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    try {
      const saved = await this.plugin.advancedPmService.addChangeLogEntry(
        this.projectId,
        {
          date: this.date,
          category: this.category,
          summary: this.summary,
          impact: this.impact,
          author: this.author,
        },
      );
      new Notice("Recorded change log entry.");
      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Unable to record change.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
