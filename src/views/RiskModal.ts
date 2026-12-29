import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  RISK_IMPACTS,
  RISK_PROBABILITIES,
  RISK_STATUSES,
  type RiskImpact,
  type RiskProbability,
  type RiskRecord,
  type RiskStatus,
} from "../models/types";

export interface RiskModalOptions {
  projectId?: string;
  existingRisk?: RiskRecord;
  onSaved?: (risk: RiskRecord) => void;
}

export class RiskModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: RiskModalOptions;
  private readonly isEditMode: boolean;

  private projectId: string;
  private description: string;
  private probability: RiskProbability;
  private impact: RiskImpact;
  private mitigation: string;
  private owner: string;
  private status: RiskStatus;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: RiskModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingRisk !== undefined;

    const existing = options.existingRisk;
    const projects = plugin.projectService.getProjects();
    this.projectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";
    this.description = existing?.description ?? "";
    this.probability = existing?.probability ?? "medium";
    this.impact = existing?.impact ?? "medium";
    this.mitigation = existing?.mitigation ?? "";
    this.owner = existing?.owner ?? "";
    this.status = existing?.status ?? "open";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit risk" : "Add risk to register",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before recording risks.",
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
      .setName("Risk description")
      .setDesc("Required. Concise statement of the potential risk event.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Third-party API rate limit may delay data migration")
          .setValue(this.description)
          .onChange((v) => {
            this.description = v;
          }),
      );

    new Setting(contentEl).setName("Probability").addDropdown((dd) => {
      for (const prob of RISK_PROBABILITIES) {
        dd.addOption(prob, prob);
      }
      dd.setValue(this.probability).onChange((v) => {
        this.probability = v as RiskProbability;
      });
    });

    new Setting(contentEl).setName("Impact").addDropdown((dd) => {
      for (const imp of RISK_IMPACTS) {
        dd.addOption(imp, imp);
      }
      dd.setValue(this.impact).onChange((v) => {
        this.impact = v as RiskImpact;
      });
    });

    new Setting(contentEl).setName("Status").addDropdown((dd) => {
      for (const st of RISK_STATUSES) {
        dd.addOption(st, st);
      }
      dd.setValue(this.status).onChange((v) => {
        this.status = v as RiskStatus;
      });
    });

    new Setting(contentEl)
      .setName("Mitigation plan")
      .setDesc("Actions to reduce probability or impact.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Implement response caching and exponential backoff")
          .setValue(this.mitigation)
          .onChange((v) => {
            this.mitigation = v;
          }),
      );

    new Setting(contentEl)
      .setName("Owner")
      .setDesc("Person responsible for monitoring or mitigating this risk.")
      .addText((text) =>
        text
          .setPlaceholder("Alex")
          .setValue(this.owner)
          .onChange((v) => {
            this.owner = v;
          }),
      );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save risk" : "Add risk",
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
      let saved: RiskRecord;
      if (this.isEditMode && this.options.existingRisk) {
        saved = await this.plugin.advancedPmService.updateRisk(
          this.options.existingRisk.projectId,
          this.options.existingRisk.id,
          {
            description: this.description,
            probability: this.probability,
            impact: this.impact,
            mitigation: this.mitigation,
            owner: this.owner,
            status: this.status,
          },
        );
        new Notice("Updated risk entry.");
      } else {
        saved = await this.plugin.advancedPmService.createRisk(this.projectId, {
          description: this.description,
          probability: this.probability,
          impact: this.impact,
          mitigation: this.mitigation,
          owner: this.owner,
          status: this.status,
        });
        new Notice("Added risk to register.");
      }
      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Unable to save risk.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
