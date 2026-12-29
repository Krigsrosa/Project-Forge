import { Modal, Notice, Setting, type App } from "obsidian";
import {
  detectProviderFromUrl,
  extractExternalRefFromUrl,
  suggestKindFromUrl,
  validateAndSanitizeExternalUrl,
} from "../integrations/ExternalLinkParser";
import type ProjectForgePlugin from "../main";
import {
  EXTERNAL_LINK_KINDS,
  EXTERNAL_PROVIDER_IDS,
  type ExternalLinkKind,
  type ExternalLinkRecord,
  type ExternalProviderId,
} from "../models/types";

export interface ExternalLinkModalOptions {
  projectId?: string;
  existingLink?: ExternalLinkRecord;
  onSaved?: (link: ExternalLinkRecord) => void;
}

interface ExternalLinkFormState {
  projectId: string;
  url: string;
  label: string;
  kind: ExternalLinkKind;
  provider: ExternalProviderId;
  externalRef: string;
  notes: string;
  kindManuallySet: boolean;
  providerManuallySet: boolean;
  refManuallySet: boolean;
}

const KIND_LABELS: Record<ExternalLinkKind, string> = {
  url: "URL",
  "cloud-folder": "Cloud folder",
  document: "External document",
  "project-ref": "External project ref",
};

const PROVIDER_LABELS: Record<ExternalProviderId, string> = {
  generic: "Generic / Web",
  github: "GitHub",
  gitlab: "GitLab",
  "google-drive": "Google Drive",
  sharepoint: "Microsoft SharePoint",
  planner: "Microsoft Planner",
  teams: "Microsoft Teams",
  jira: "Jira",
  linear: "Linear",
  trello: "Trello",
  caldav: "CalDAV",
};

/**
 * Native Obsidian modal for creating and editing offline-first external links
 * stored in project Markdown notes (`## External Links` / `## Documents`).
 */
export class ExternalLinkModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: ExternalLinkModalOptions;
  private readonly isEditMode: boolean;
  private state: ExternalLinkFormState;
  private errorEl: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: ExternalLinkModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingLink !== undefined;

    const existing = options.existingLink;
    const projects = plugin.projectService.getProjects();
    const defaultProjectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";

    this.state = existing
      ? {
          projectId: existing.projectId,
          url: existing.url,
          label: existing.label,
          kind: existing.kind,
          provider: existing.provider,
          externalRef: existing.externalRef,
          notes: existing.notes,
          kindManuallySet: true,
          providerManuallySet: true,
          refManuallySet: true,
        }
      : {
          projectId: defaultProjectId,
          url: "",
          label: "",
          kind: "url",
          provider: "generic",
          externalRef: "",
          notes: "",
          kindManuallySet: false,
          providerManuallySet: false,
          refManuallySet: false,
        };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit external link" : "Add external link",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before adding external links.",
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
          "Project note where this link is stored under ## External Links (or ## Documents).",
        )
        .addDropdown((dropdown) => {
          for (const proj of projects) {
            dropdown.addOption(proj.id, proj.name);
          }
          dropdown.setValue(this.state.projectId).onChange((value) => {
            this.state.projectId = value;
          });
        });
    }

    let kindDropdownRef: { setValue: (v: string) => unknown } | null = null;
    let providerDropdownRef: { setValue: (v: string) => unknown } | null = null;
    let refInputRef: { setValue: (v: string) => unknown } | null = null;

    new Setting(contentEl)
      .setName("URL")
      .setDesc(
        "Supported schemes: https://, http://, file://, obsidian://, msteams://, onedrive://. Never include credentials in URLs.",
      )
      .addText((text) => {
        text
          .setPlaceholder("https://github.com/owner/repo")
          .setValue(this.state.url)
          .onChange((value) => {
            this.state.url = value;
            this.handleUrlAutoDetect(
              value,
              kindDropdownRef,
              providerDropdownRef,
              refInputRef,
            );
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    this.hintEl = contentEl.createDiv({
      cls: "project-forge-muted project-forge-link-detect-hint",
    });

    new Setting(contentEl)
      .setName("Label")
      .setDesc("Human-readable link title displayed in Markdown and views.")
      .addText((text) =>
        text
          .setPlaceholder("Project Repository / Design Spec / Shared Drive")
          .setValue(this.state.label)
          .onChange((value) => {
            this.state.label = value;
          }),
      );

    new Setting(contentEl)
      .setName("Link type")
      .setDesc("Category of the external resource.")
      .addDropdown((dropdown) => {
        kindDropdownRef = dropdown;
        for (const kind of EXTERNAL_LINK_KINDS) {
          dropdown.addOption(kind, KIND_LABELS[kind]);
        }
        dropdown.setValue(this.state.kind).onChange((value) => {
          this.state.kind = value as ExternalLinkKind;
          this.state.kindManuallySet = true;
        });
      });

    new Setting(contentEl)
      .setName("Provider")
      .setDesc("External system provider (auto-detected offline from URL).")
      .addDropdown((dropdown) => {
        providerDropdownRef = dropdown;
        for (const provider of EXTERNAL_PROVIDER_IDS) {
          dropdown.addOption(provider, PROVIDER_LABELS[provider]);
        }
        dropdown.setValue(this.state.provider).onChange((value) => {
          this.state.provider = value as ExternalProviderId;
          this.state.providerManuallySet = true;
        });
      });

    new Setting(contentEl)
      .setName("External reference")
      .setDesc(
        "Optional stable reference used by opt-in adapters (e.g. owner/repo, Drive folder ID, or Planner plan ID).",
      )
      .addText((text) => {
        refInputRef = text;
        text
          .setPlaceholder("owner/repo")
          .setValue(this.state.externalRef)
          .onChange((value) => {
            this.state.externalRef = value;
            this.state.refManuallySet = value.trim().length > 0;
          });
      });

    new Setting(contentEl)
      .setName("Notes")
      .setDesc("Optional short context stored inline in Markdown.")
      .addText((text) =>
        text
          .setPlaceholder("Primary source repository for release artifacts")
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
      text: this.isEditMode ? "Save link" : "Add link",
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

  private handleUrlAutoDetect(
    rawUrl: string,
    kindDropdown: { setValue: (v: string) => unknown } | null,
    providerDropdown: { setValue: (v: string) => unknown } | null,
    refInput: { setValue: (v: string) => unknown } | null,
  ): void {
    const check = validateAndSanitizeExternalUrl(rawUrl);
    if (!check.valid) {
      if (this.hintEl) {
        this.hintEl.setText(rawUrl.trim() ? (check.error ?? "") : "");
      }
      return;
    }

    const detectedProvider = detectProviderFromUrl(check.url);
    const detectedKind = suggestKindFromUrl(check.url, detectedProvider);
    const detectedRef = extractExternalRefFromUrl(check.url, detectedProvider);

    if (!this.state.providerManuallySet) {
      this.state.provider = detectedProvider;
      providerDropdown?.setValue(detectedProvider);
    }
    if (!this.state.kindManuallySet) {
      this.state.kind = detectedKind;
      kindDropdown?.setValue(detectedKind);
    }
    if (!this.state.refManuallySet) {
      this.state.externalRef = detectedRef;
      refInput?.setValue(detectedRef);
    }

    if (this.hintEl) {
      const refHint = detectedRef ? ` · Ref: ${detectedRef}` : "";
      this.hintEl.setText(
        `Detected: ${PROVIDER_LABELS[detectedProvider]} (${KIND_LABELS[detectedKind]})${refHint}`,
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

    const check = validateAndSanitizeExternalUrl(this.state.url);
    if (!check.valid) {
      this.showError(check.error ?? "Please enter a valid external URL.");
      return;
    }

    if (!this.state.projectId) {
      this.showError("Please select a project.");
      return;
    }

    this.isSubmitting = true;
    try {
      let saved: ExternalLinkRecord;
      if (this.isEditMode && this.options.existingLink) {
        saved = await this.plugin.externalLinkService.updateLink(
          this.options.existingLink.projectId,
          this.options.existingLink.id,
          {
            label: this.state.label.trim() || check.url,
            url: check.url,
            kind: this.state.kind,
            provider: this.state.provider,
            externalRef: this.state.externalRef.trim(),
            notes: this.state.notes.trim(),
          },
        );
        new Notice(`Updated external link "${saved.label}".`);
      } else {
        saved = await this.plugin.externalLinkService.createLink(
          this.state.projectId,
          {
            label: this.state.label.trim() || check.url,
            url: check.url,
            kind: this.state.kind,
            provider: this.state.provider,
            externalRef: this.state.externalRef.trim(),
            notes: this.state.notes.trim(),
          },
        );
        new Notice(`Added external link "${saved.label}".`);
      }

      this.options.onSaved?.(saved);
      this.close();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to save external link.";
      this.showError(msg);
    } finally {
      this.isSubmitting = false;
    }
  }
}
