import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  type IssueRecord,
  type IssueSeverity,
  type IssueStatus,
} from "../models/types";
import { parseOptionList } from "../utils/validation";

export interface IssueModalOptions {
  projectId?: string;
  existingIssue?: IssueRecord;
  onSaved?: (issue: IssueRecord) => void;
}

export class IssueModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: IssueModalOptions;
  private readonly isEditMode: boolean;

  private projectId: string;
  private title: string;
  private description: string;
  private severity: IssueSeverity;
  private status: IssueStatus;
  private owner: string;
  private reportedDate: string;
  private relatedTasksText: string;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: IssueModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingIssue !== undefined;

    const existing = options.existingIssue;
    const projects = plugin.projectService.getProjects();
    this.projectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";
    this.title = existing?.title ?? "";
    this.description = existing?.description ?? "";
    this.severity = existing?.severity ?? "medium";
    this.status = existing?.status ?? "open";
    this.owner = existing?.owner ?? "";
    this.reportedDate = existing?.reportedDate ?? "";
    this.relatedTasksText = existing?.relatedTasks.join(", ") ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit issue" : "Log project issue",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before logging issues.",
        cls: "project-forge-body",
      });
      return;
    }

    if (!this.isEditMode) {
      new Setting(contentEl).setName("Project").addDropdown((dd) => {
        for (const p of projects) {
          dd.addOption(p.id, p.name);
        }
        dd.setValue(this.projectId).onChange((v) => {
          this.projectId = v;
        });
      });
    }

    new Setting(contentEl)
      .setName("Issue title")
      .setDesc("Required concise summary of the issue.")
      .addText((text) =>
        text
          .setPlaceholder("Staging deployment blocked by missing certificate")
          .setValue(this.title)
          .onChange((v) => {
            this.title = v;
          }),
      );

    new Setting(contentEl)
      .setName("Details")
      .setDesc("Optional context or reproduction details.")
      .addTextArea((text) =>
        text.setValue(this.description).onChange((v) => {
          this.description = v;
        }),
      );

    new Setting(contentEl).setName("Severity").addDropdown((dd) => {
      for (const sev of ISSUE_SEVERITIES) {
        dd.addOption(sev, sev);
      }
      dd.setValue(this.severity).onChange((v) => {
        this.severity = v as IssueSeverity;
      });
    });

    new Setting(contentEl).setName("Status").addDropdown((dd) => {
      for (const st of ISSUE_STATUSES) {
        dd.addOption(st, st);
      }
      dd.setValue(this.status).onChange((v) => {
        this.status = v as IssueStatus;
      });
    });

    new Setting(contentEl).setName("Owner").addText((text) =>
      text
        .setPlaceholder("Sam")
        .setValue(this.owner)
        .onChange((v) => {
          this.owner = v;
        }),
    );

    new Setting(contentEl)
      .setName("Reported date")
      .setDesc("Optional YYYY-MM-DD (defaults to today).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.reportedDate).onChange((v) => {
          this.reportedDate = v;
        });
      });

    new Setting(contentEl)
      .setName("Related task IDs")
      .setDesc("Optional comma-separated task IDs (e.g. pft-a1b2c3d4).")
      .addText((text) =>
        text
          .setPlaceholder("pft-a1b2c3d4")
          .setValue(this.relatedTasksText)
          .onChange((v) => {
            this.relatedTasksText = v;
          }),
      );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save issue" : "Log issue",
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
      const relatedTasks = parseOptionList(this.relatedTasksText);
      let saved: IssueRecord;
      if (this.isEditMode && this.options.existingIssue) {
        saved = await this.plugin.advancedPmService.updateIssue(
          this.options.existingIssue.projectId,
          this.options.existingIssue.id,
          {
            title: this.title,
            description: this.description,
            severity: this.severity,
            status: this.status,
            owner: this.owner,
            reportedDate: this.reportedDate || null,
            relatedTasks,
          },
        );
        new Notice("Updated issue.");
      } else {
        saved = await this.plugin.advancedPmService.createIssue(
          this.projectId,
          {
            title: this.title,
            description: this.description,
            severity: this.severity,
            status: this.status,
            owner: this.owner,
            reportedDate: this.reportedDate || null,
            relatedTasks,
          },
        );
        new Notice("Logged project issue.");
      }
      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Unable to save issue.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
