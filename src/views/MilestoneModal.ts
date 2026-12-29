import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  MILESTONE_STATUSES,
  type MilestoneRecord,
  type MilestoneStatus,
} from "../models/types";
import { parseOptionList } from "../utils/validation";

export interface MilestoneModalOptions {
  projectId?: string;
  existingMilestone?: MilestoneRecord;
  onSaved?: (milestone: MilestoneRecord) => void;
}

interface MilestoneFormState {
  projectId: string;
  title: string;
  status: MilestoneStatus;
  plannedDate: string;
  actualDate: string;
  deliverablesText: string;
  relatedNotesText: string;
}

/**
 * Native Obsidian modal for creating and editing project milestones.
 */
export class MilestoneModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: MilestoneModalOptions;
  private readonly isEditMode: boolean;
  private state: MilestoneFormState;
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: MilestoneModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingMilestone !== undefined;

    const existing = options.existingMilestone;
    const projects = plugin.projectService.getProjects();
    const defaultProjectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";

    this.state = existing
      ? {
          projectId: existing.projectId,
          title: existing.title,
          status: existing.status,
          plannedDate: existing.plannedDate ?? "",
          actualDate: existing.actualDate ?? "",
          deliverablesText: existing.deliverables.join("\n"),
          relatedNotesText: existing.relatedNotes.join(", "),
        }
      : {
          projectId: defaultProjectId,
          title: "",
          status: "planned",
          plannedDate: "",
          actualDate: "",
          deliverablesText: "",
          relatedNotesText: "",
        };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit milestone" : "Create new milestone",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before adding milestones.",
        cls: "project-forge-body",
      });
      const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
      const closeBtn = footer.createEl("button", {
        text: "Close",
        attr: { type: "button" },
      });
      closeBtn.addEventListener("click", () => this.close());
      return;
    }

    this.errorEl = contentEl.createDiv({
      cls: "project-forge-error-banner is-hidden",
      attr: { role: "alert" },
    });

    if (!this.isEditMode) {
      new Setting(contentEl)
        .setName("Parent project")
        .setDesc("Project note where this milestone will be stored.")
        .addDropdown((dropdown) => {
          for (const project of projects) {
            dropdown.addOption(project.id, project.name);
          }
          dropdown.setValue(this.state.projectId).onChange((value) => {
            this.state.projectId = value;
          });
        });
    }

    new Setting(contentEl)
      .setName("Title")
      .setDesc("Required milestone name.")
      .addText((text) => {
        text
          .setPlaceholder("Public Beta Release")
          .setValue(this.state.title)
          .onChange((value) => {
            this.state.title = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    new Setting(contentEl).setName("Status").addDropdown((dropdown) => {
      for (const status of MILESTONE_STATUSES) {
        dropdown.addOption(status, status);
      }
      dropdown.setValue(this.state.status).onChange((value) => {
        this.state.status = value as MilestoneStatus;
      });
    });

    new Setting(contentEl)
      .setName("Planned date")
      .setDesc("Target date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.plannedDate).onChange((value) => {
          this.state.plannedDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Actual date")
      .setDesc("Date achieved (auto-filled when set to achieved).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.actualDate).onChange((value) => {
          this.state.actualDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Deliverables")
      .setDesc("Associated deliverables (one per line or semicolon-separated).")
      .addTextArea((text) =>
        text
          .setPlaceholder("API Specification\nLaunch Checklist")
          .setValue(this.state.deliverablesText)
          .onChange((value) => {
            this.state.deliverablesText = value;
          }),
      );

    new Setting(contentEl)
      .setName("Related notes")
      .setDesc("Comma-separated note names or paths linked via [[wikilinks]].")
      .addText((text) =>
        text
          .setPlaceholder("Release Notes, Go-Live Plan")
          .setValue(this.state.relatedNotesText)
          .onChange((value) => {
            this.state.relatedNotesText = value;
          }),
      );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save milestone" : "Create milestone",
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

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.setText(message);
    this.errorEl.removeClass("is-hidden");
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;
    if (this.errorEl) {
      this.errorEl.addClass("is-hidden");
    }

    const deliverables = this.state.deliverablesText
      .split(/[\n;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const relatedNotes = parseOptionList(this.state.relatedNotesText);

    this.isSubmitting = true;
    try {
      let saved: MilestoneRecord;
      if (this.isEditMode && this.options.existingMilestone) {
        saved = await this.plugin.milestoneService.updateMilestone(
          this.state.projectId,
          this.options.existingMilestone.id,
          {
            title: this.state.title,
            status: this.state.status,
            plannedDate: this.state.plannedDate || null,
            actualDate: this.state.actualDate || null,
            deliverables,
            relatedNotes,
          },
        );
        new Notice(`Updated milestone "${saved.title}".`);
      } else {
        saved = await this.plugin.milestoneService.createMilestone(
          this.state.projectId,
          {
            title: this.state.title,
            status: this.state.status,
            plannedDate: this.state.plannedDate || null,
            actualDate: this.state.actualDate || null,
            deliverables,
            relatedNotes,
          },
        );
        new Notice(`Created milestone "${saved.title}".`);
      }

      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      this.showError(
        error instanceof Error ? error.message : "Unable to save milestone.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
