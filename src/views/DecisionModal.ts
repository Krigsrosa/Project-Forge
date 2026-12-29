import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import type { DecisionRecord } from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";
import { parseOptionList } from "../utils/validation";

export interface DecisionModalOptions {
  projectId?: string;
  existingDecision?: DecisionRecord;
  onSaved?: (decision: DecisionRecord) => void;
}

interface DecisionFormState {
  projectId: string;
  title: string;
  date: string;
  context: string;
  relatedTasksText: string;
  relatedNotes: string[];
  attachments: string[];
}

/**
 * Native Obsidian modal for recording and editing project Decision Log entries,
 * with a vault note dropdown for related notes and file attachment support
 * (stored inside `<project>/documentation/`) for decision evidence.
 */
export class DecisionModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: DecisionModalOptions;
  private readonly isEditMode: boolean;
  private state: DecisionFormState;
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: DecisionModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingDecision !== undefined;

    const existing = options.existingDecision;
    const projects = plugin.projectService.getProjects();
    const defaultProjectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";

    this.state = existing
      ? {
          projectId: existing.projectId,
          title: existing.title,
          date: existing.date ?? "",
          context: existing.context,
          relatedTasksText: existing.relatedTasks.join(", "),
          relatedNotes: [...existing.relatedNotes],
          attachments: [...(existing.attachments ?? [])],
        }
      : {
          projectId: defaultProjectId,
          title: "",
          date: formatLocalDateToIso(new Date()),
          context: "",
          relatedTasksText: "",
          relatedNotes: [],
          attachments: [],
        };
  }

  onOpen(): void {
    this.renderForm();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderForm(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit decision" : "Record project decision",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before recording decisions.",
        cls: "project-forge-body",
      });
      return;
    }

    this.errorEl = contentEl.createDiv({
      cls: "project-forge-error-banner is-hidden",
      attr: { role: "alert" },
    });

    if (!this.isEditMode) {
      new Setting(contentEl)
        .setName("Project")
        .setDesc(
          "Project note where this decision is logged under ## Decisions.",
        )
        .addDropdown((dropdown) => {
          for (const proj of projects) {
            dropdown.addOption(proj.id, proj.name);
          }
          dropdown.setValue(this.state.projectId).onChange((value) => {
            this.state.projectId = value;
            this.renderForm();
          });
        });
    }

    new Setting(contentEl)
      .setName("Decision")
      .setDesc("Required concise statement of what was decided.")
      .addText((text) => {
        text
          .setPlaceholder("Approve Alloy B-14 for industrial trials")
          .setValue(this.state.title)
          .onChange((value) => {
            this.state.title = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    new Setting(contentEl)
      .setName("Date")
      .setDesc("Date the decision was made (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.date).onChange((value) => {
          this.state.date = value;
        });
      });

    new Setting(contentEl)
      .setName("Context & rationale")
      .setDesc("Why this decision was made and key trade-offs considered.")
      .addTextArea((text) =>
        text
          .setPlaceholder(
            "Meets tensile strength and corrosion targets with lower raw material cost.",
          )
          .setValue(this.state.context)
          .onChange((value) => {
            this.state.context = value;
          }),
      );

    new Setting(contentEl)
      .setName("Related tasks")
      .setDesc("Comma-separated task IDs (e.g. pft-a1b2c3d4).")
      .addText((text) =>
        text
          .setPlaceholder("pft-a1b2c3d4")
          .setValue(this.state.relatedTasksText)
          .onChange((value) => {
            this.state.relatedTasksText = value;
          }),
      );

    this.renderRelatedNotesPicker(contentEl);
    this.renderAttachmentsPicker(contentEl);

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save decision" : "Record decision",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit();
    });
  }

  private renderRelatedNotesPicker(containerEl: HTMLElement): void {
    const notes = this.plugin.knowledgeService.getVaultMarkdownNotes(
      this.state.projectId,
    );
    let selectedNote = "";

    const setting = new Setting(containerEl)
      .setName("Related notes")
      .setDesc("Select existing vault notes to link to this decision.");

    setting.addDropdown((dropdown) => {
      dropdown.addOption("", "— Select a note —");
      for (const file of notes) {
        const value = file.path.replace(/\.md$/i, "");
        dropdown.addOption(value, file.path);
      }
      dropdown.onChange((value) => {
        selectedNote = value;
      });
    });

    setting.addButton((btn) =>
      btn.setButtonText("Add").onClick(() => {
        if (!selectedNote) return;
        if (!this.state.relatedNotes.includes(selectedNote)) {
          this.state.relatedNotes.push(selectedNote);
          this.renderForm();
        }
      }),
    );

    if (this.state.relatedNotes.length > 0) {
      const chipWrap = containerEl.createDiv({
        cls: "project-forge-chip-list",
      });
      for (const note of this.state.relatedNotes) {
        const chip = chipWrap.createSpan({ cls: "project-forge-chip" });
        chip.createSpan({ text: note });
        const removeBtn = chip.createEl("button", {
          text: "×",
          cls: "project-forge-chip-remove",
          attr: { type: "button", "aria-label": `Remove ${note}` },
        });
        removeBtn.addEventListener("click", () => {
          this.state.relatedNotes = this.state.relatedNotes.filter(
            (n) => n !== note,
          );
          this.renderForm();
        });
      }
    }
  }

  private renderAttachmentsPicker(containerEl: HTMLElement): void {
    const vaultFiles = this.plugin.knowledgeService.getVaultAttachmentFiles(
      this.state.projectId,
    );
    let selectedFile = "";

    const attachSetting = new Setting(containerEl)
      .setName("Evidence / proof attachments")
      .setDesc(
        "Upload files (PDF, PNG, DOCX, etc.) into the project's documentation/ folder or attach an existing vault file.",
      );

    attachSetting.addDropdown((dropdown) => {
      dropdown.addOption("", "— Select existing file —");
      for (const file of vaultFiles) {
        dropdown.addOption(file.path, file.path);
      }
      dropdown.onChange((value) => {
        selectedFile = value;
      });
    });

    attachSetting.addButton((btn) =>
      btn.setButtonText("Attach").onClick(() => {
        if (!selectedFile) return;
        if (!this.state.attachments.includes(selectedFile)) {
          this.state.attachments.push(selectedFile);
          this.renderForm();
        }
      }),
    );

    const uploadRow = containerEl.createDiv({
      cls: "project-forge-upload-row",
    });
    const fileInput = uploadRow.createEl("input", {
      attr: {
        type: "file",
        multiple: "true",
        accept:
          ".pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt",
        "aria-label": "Upload decision evidence attachment",
      },
    });
    fileInput.addEventListener("change", () => {
      void this.handleFileUpload(fileInput);
    });

    if (this.state.attachments.length > 0) {
      const chipWrap = containerEl.createDiv({
        cls: "project-forge-chip-list",
      });
      for (const att of this.state.attachments) {
        const chip = chipWrap.createSpan({ cls: "project-forge-chip" });
        const label = att.split("/").pop() ?? att;
        chip.createSpan({ text: `📎 ${label}`, attr: { title: att } });
        const removeBtn = chip.createEl("button", {
          text: "×",
          cls: "project-forge-chip-remove",
          attr: { type: "button", "aria-label": `Remove ${label}` },
        });
        removeBtn.addEventListener("click", () => {
          this.state.attachments = this.state.attachments.filter(
            (a) => a !== att,
          );
          this.renderForm();
        });
      }
    }
  }

  private async handleFileUpload(input: HTMLInputElement): Promise<void> {
    const files = input.files;
    if (!files || files.length === 0) return;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file) continue;
        const buffer = await file.arrayBuffer();
        const savedPath =
          await this.plugin.knowledgeService.saveAttachmentToProjectFolder(
            this.state.projectId,
            file.name,
            buffer,
            "documentation",
          );
        if (!this.state.attachments.includes(savedPath)) {
          this.state.attachments.push(savedPath);
        }
      }
      new Notice(`Saved ${files.length} attachment(s) to documentation/.`);
      this.renderForm();
    } catch (error) {
      this.showError(
        error instanceof Error
          ? error.message
          : "Unable to save attachment file.",
      );
    }
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.setText(message);
    this.errorEl.removeClass("is-hidden");
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;
    if (this.errorEl) this.errorEl.addClass("is-hidden");

    const relatedTasks = parseOptionList(this.state.relatedTasksText);

    this.isSubmitting = true;
    try {
      let saved: DecisionRecord;
      if (this.isEditMode && this.options.existingDecision) {
        saved = await this.plugin.knowledgeService.updateDecision(
          this.state.projectId,
          this.options.existingDecision.id,
          {
            title: this.state.title,
            date: this.state.date || null,
            context: this.state.context,
            relatedTasks,
            relatedNotes: this.state.relatedNotes,
            attachments: this.state.attachments,
          },
        );
        new Notice(`Updated decision "${saved.title}".`);
      } else {
        saved = await this.plugin.knowledgeService.createDecision(
          this.state.projectId,
          {
            title: this.state.title,
            date: this.state.date || null,
            context: this.state.context,
            relatedTasks,
            relatedNotes: this.state.relatedNotes,
            attachments: this.state.attachments,
          },
        );
        new Notice(`Recorded decision "${saved.title}".`);
      }

      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      this.showError(
        error instanceof Error ? error.message : "Unable to save decision.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
