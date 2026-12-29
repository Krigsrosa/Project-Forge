import { Modal, Notice, Setting, type App } from "obsidian";
import { MEETING_TYPES } from "../core/templates";
import type ProjectForgePlugin from "../main";
import { formatLocalDateToIso } from "../utils/dates";
import { parseOptionList } from "../utils/validation";

export type QuickNoteMode = "meeting" | "analysis";

export interface QuickNoteModalOptions {
  mode: QuickNoteMode;
  projectId?: string;
  onCreated?: (filePath: string) => void;
}

/**
 * Quick-creation modal for Meeting and Analysis notes from the Project
 * Dashboard, generating Markdown notes inside `<project>/meetings/` or
 * `<project>/analysis/` using the built-in or custom templates.
 */
export class QuickNoteModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: QuickNoteModalOptions;
  private projectId: string;
  private title = "";
  private date: string;
  private endDate = "";
  private meetingType = "Weekly";
  private attendeesText = "";
  private status = "active";
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: QuickNoteModalOptions,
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

    const isMeeting = this.options.mode === "meeting";
    contentEl.createEl("h2", {
      text: isMeeting ? "New Meeting Note" : "New Analysis Note",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before creating project notes.",
        cls: "project-forge-body",
      });
      return;
    }

    contentEl.createEl("p", {
      text: isMeeting
        ? "Creates a meeting note inside the project's meetings/ folder and links it automatically."
        : "Creates an analysis note inside the project's analysis/ folder and links it automatically.",
      cls: "project-forge-hint",
    });

    this.errorEl = contentEl.createDiv({
      cls: "project-forge-error-banner is-hidden",
      attr: { role: "alert" },
    });

    new Setting(contentEl).setName("Project").addDropdown((dropdown) => {
      for (const proj of projects) {
        dropdown.addOption(proj.id, proj.name);
      }
      dropdown.setValue(this.projectId).onChange((value) => {
        this.projectId = value;
      });
    });

    new Setting(contentEl)
      .setName(isMeeting ? "Meeting title" : "Analysis title")
      .setDesc("Required. Used as the note heading and file name.")
      .addText((text) => {
        text
          .setPlaceholder(
            isMeeting
              ? "Weekly Technical Sync"
              : "Metallography & Tensile Comparison",
          )
          .setValue(this.title)
          .onChange((value) => {
            this.title = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    if (isMeeting) {
      new Setting(contentEl).setName("Meeting date").addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.date).onChange((value) => {
          this.date = value;
        });
      });

      new Setting(contentEl).setName("Meeting type").addDropdown((dropdown) => {
        for (const type of MEETING_TYPES) {
          dropdown.addOption(type, type);
        }
        dropdown.setValue(this.meetingType).onChange((value) => {
          this.meetingType = value;
        });
      });

      new Setting(contentEl)
        .setName("Attendees")
        .setDesc("Optional comma-separated list of participants.")
        .addText((text) =>
          text
            .setPlaceholder("Alice, Bob, Lab Team")
            .setValue(this.attendeesText)
            .onChange((value) => {
              this.attendeesText = value;
            }),
        );
    } else {
      new Setting(contentEl).setName("Start date").addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.date).onChange((value) => {
          this.date = value;
        });
      });

      new Setting(contentEl)
        .setName("Target end date")
        .setDesc("Optional.")
        .addText((text) => {
          text.inputEl.type = "date";
          text.setValue(this.endDate).onChange((value) => {
            this.endDate = value;
          });
        });

      new Setting(contentEl).setName("Status").addDropdown((dropdown) => {
        for (const st of this.plugin.settings.availableStatuses) {
          dropdown.addOption(st, st);
        }
        dropdown.setValue(this.status).onChange((value) => {
          this.status = value;
        });
      });
    }

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: isMeeting ? "Create meeting note" : "Create analysis note",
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
    if (this.errorEl) this.errorEl.addClass("is-hidden");

    this.isSubmitting = true;
    try {
      const created =
        this.options.mode === "meeting"
          ? await this.plugin.knowledgeService.createMeetingNote(
              this.projectId,
              {
                title: this.title,
                date: this.date,
                meetingType: this.meetingType,
                attendees: parseOptionList(this.attendeesText),
              },
            )
          : await this.plugin.knowledgeService.createAnalysisNote(
              this.projectId,
              {
                title: this.title,
                startDate: this.date,
                endDate: this.endDate || undefined,
                status: this.status,
              },
            );

      new Notice(`Created "${created.path}".`);
      await this.plugin.knowledgeService.openNote(created.path, this.projectId);
      this.options.onCreated?.(created.path);
      this.close();
    } catch (error) {
      this.showError(
        error instanceof Error ? error.message : "Unable to create note.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
