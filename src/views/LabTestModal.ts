import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  LAB_TEST_STATUSES,
  type LabTestRecord,
  type LabTestStatus,
} from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export interface LabTestModalOptions {
  projectId?: string;
  existingLabTest?: LabTestRecord;
  onSaved?: (labTest: LabTestRecord) => void;
}

interface LabTestFormState {
  projectId: string;
  code: string;
  title: string;
  status: LabTestStatus;
  startDate: string;
  expectedEndDate: string;
  actualEndDate: string;
  reportNote: string;
  reportAttachments: string[];
  notes: string;
}

/**
 * Native Obsidian modal for creating and editing Laboratory Test traceability
 * records with test code, start/expected end dates, linked report note, and
 * report file attachments (PDF, PNG, DOCX, etc. saved in `documentation/`).
 */
export class LabTestModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: LabTestModalOptions;
  private readonly isEditMode: boolean;
  private state: LabTestFormState;
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: LabTestModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingLabTest !== undefined;

    const existing = options.existingLabTest;
    const projects = plugin.projectService.getProjects();
    const defaultProjectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";

    this.state = existing
      ? {
          projectId: existing.projectId,
          code: existing.code,
          title: existing.title,
          status: existing.status,
          startDate: existing.startDate ?? "",
          expectedEndDate: existing.expectedEndDate ?? "",
          actualEndDate: existing.actualEndDate ?? "",
          reportNote: existing.reportNote,
          reportAttachments: [...existing.reportAttachments],
          notes: existing.notes,
        }
      : {
          projectId: defaultProjectId,
          code: "",
          title: "",
          status: "planned",
          startDate: formatLocalDateToIso(new Date()),
          expectedEndDate: "",
          actualEndDate: "",
          reportNote: "",
          reportAttachments: [],
          notes: "",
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
      text: this.isEditMode
        ? "Edit laboratory test"
        : "Add laboratory test code",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before recording laboratory tests.",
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
          "Project note where this test code is stored under ## Lab Tests.",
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
      .setName("Test code")
      .setDesc("Required traceability identifier (e.g. LAB-2026-042).")
      .addText((text) => {
        text
          .setPlaceholder("LAB-2026-042")
          .setValue(this.state.code)
          .onChange((value) => {
            this.state.code = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    new Setting(contentEl)
      .setName("Test description")
      .setDesc("Short description of the test scope or method.")
      .addText((text) =>
        text
          .setPlaceholder("Tensile & elongation evaluation (Batch B)")
          .setValue(this.state.title)
          .onChange((value) => {
            this.state.title = value;
          }),
      );

    new Setting(contentEl).setName("Status").addDropdown((dropdown) => {
      for (const status of LAB_TEST_STATUSES) {
        dropdown.addOption(status, status);
      }
      dropdown.setValue(this.state.status).onChange((value) => {
        this.state.status = value as LabTestStatus;
      });
    });

    new Setting(contentEl)
      .setName("Start date")
      .setDesc("Date the laboratory test started (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.startDate).onChange((value) => {
          this.state.startDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Expected end date")
      .setDesc("Forecasted completion date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.expectedEndDate).onChange((value) => {
          this.state.expectedEndDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Actual end date")
      .setDesc("Optional actual completion date once finished.")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.actualEndDate).onChange((value) => {
          this.state.actualEndDate = value;
        });
      });

    const notes = this.plugin.knowledgeService.getVaultMarkdownNotes(
      this.state.projectId,
    );
    new Setting(contentEl)
      .setName("Report note")
      .setDesc("Optional Obsidian note containing test analysis or report.")
      .addDropdown((dropdown) => {
        dropdown.addOption("", "— None —");
        const seen = new Set<string>();
        for (const file of notes) {
          const val = file.path.replace(/\.md$/i, "");
          seen.add(val);
          dropdown.addOption(val, file.path);
        }
        if (this.state.reportNote && !seen.has(this.state.reportNote)) {
          dropdown.addOption(this.state.reportNote, this.state.reportNote);
        }
        dropdown.setValue(this.state.reportNote).onChange((value) => {
          this.state.reportNote = value;
        });
      });

    this.renderAttachmentsPicker(contentEl);

    new Setting(contentEl)
      .setName("Notes")
      .setDesc("Optional observations, lab contact, or sample details.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Sample lot #14 sent to Materials Lab...")
          .setValue(this.state.notes)
          .onChange((value) => {
            this.state.notes = value;
          }),
      );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save lab test" : "Add lab test",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit();
    });
  }

  private renderAttachmentsPicker(containerEl: HTMLElement): void {
    const vaultFiles = this.plugin.knowledgeService.getVaultAttachmentFiles(
      this.state.projectId,
    );
    let selectedFile = "";

    const attachSetting = new Setting(containerEl)
      .setName("Report attachments")
      .setDesc(
        "Upload report files (PDF, PNG, DOCX, XLSX, etc.) into documentation/ or attach an existing vault file.",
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
        if (!this.state.reportAttachments.includes(selectedFile)) {
          this.state.reportAttachments.push(selectedFile);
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
        "aria-label": "Upload lab test report attachment",
      },
    });
    fileInput.addEventListener("change", () => {
      void this.handleFileUpload(fileInput);
    });

    if (this.state.reportAttachments.length > 0) {
      const chipWrap = containerEl.createDiv({
        cls: "project-forge-chip-list",
      });
      for (const att of this.state.reportAttachments) {
        const chip = chipWrap.createSpan({ cls: "project-forge-chip" });
        const label = att.split("/").pop() ?? att;
        chip.createSpan({ text: `📎 ${label}`, attr: { title: att } });
        const removeBtn = chip.createEl("button", {
          text: "×",
          cls: "project-forge-chip-remove",
          attr: { type: "button", "aria-label": `Remove ${label}` },
        });
        removeBtn.addEventListener("click", () => {
          this.state.reportAttachments = this.state.reportAttachments.filter(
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
        if (!this.state.reportAttachments.includes(savedPath)) {
          this.state.reportAttachments.push(savedPath);
        }
      }
      new Notice(`Saved ${files.length} report file(s) to documentation/.`);
      this.renderForm();
    } catch (error) {
      this.showError(
        error instanceof Error
          ? error.message
          : "Unable to save report attachment.",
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

    this.isSubmitting = true;
    try {
      let saved: LabTestRecord;
      if (this.isEditMode && this.options.existingLabTest) {
        saved = await this.plugin.knowledgeService.updateLabTest(
          this.state.projectId,
          this.options.existingLabTest.id,
          {
            code: this.state.code,
            title: this.state.title,
            status: this.state.status,
            startDate: this.state.startDate || null,
            expectedEndDate: this.state.expectedEndDate || null,
            actualEndDate: this.state.actualEndDate || null,
            reportNote: this.state.reportNote,
            reportAttachments: this.state.reportAttachments,
            notes: this.state.notes,
          },
        );
        new Notice(`Updated lab test "${saved.code}".`);
      } else {
        saved = await this.plugin.knowledgeService.createLabTest(
          this.state.projectId,
          {
            code: this.state.code,
            title: this.state.title,
            status: this.state.status,
            startDate: this.state.startDate || null,
            expectedEndDate: this.state.expectedEndDate || null,
            actualEndDate: this.state.actualEndDate || null,
            reportNote: this.state.reportNote,
            reportAttachments: this.state.reportAttachments,
            notes: this.state.notes,
          },
        );
        new Notice(`Added lab test "${saved.code}".`);
      }

      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      this.showError(
        error instanceof Error ? error.message : "Unable to save lab test.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
