import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import { BUILTIN_PROJECT_TEMPLATES } from "../core/templates";
import type ProjectForgePlugin from "../main";
import type { CalendarWeekStart, PropertyMapping } from "../models/types";
import {
  isValidYamlKey,
  normalizeFolderPath,
  parseFolderList,
  parseOptionList,
  validatePropertyMapping,
} from "../utils/validation";
import {
  createDefaultSettings,
  DEFAULT_PROPERTY_MAPPING,
  formatKanbanColumnSpec,
  formatStatusWorkflowSpec,
  parseKanbanColumnSpec,
  parseStatusWorkflowSpec,
} from "./defaults";

interface PropertyFieldMeta {
  key: keyof PropertyMapping;
  label: string;
  description: string;
}

const PROPERTY_FIELDS: readonly PropertyFieldMeta[] = [
  {
    key: "type",
    label: "Type property",
    description:
      "Frontmatter key identifying a note as a Project Forge project.",
  },
  {
    key: "id",
    label: "Project ID property",
    description:
      "Frontmatter key storing the stable unique project identifier.",
  },
  {
    key: "name",
    label: "Project name property",
    description: "Frontmatter key for the project display name.",
  },
  {
    key: "description",
    label: "Description property",
    description: "Frontmatter key for the short project summary.",
  },
  {
    key: "category",
    label: "Category property",
    description: "Frontmatter key for the optional portfolio category.",
  },
  {
    key: "status",
    label: "Status property",
    description: "Frontmatter key for the project status.",
  },
  {
    key: "priority",
    label: "Priority property",
    description: "Frontmatter key for the project priority.",
  },
  {
    key: "startDate",
    label: "Start date property",
    description: "Frontmatter key for the ISO 8601 start date (YYYY-MM-DD).",
  },
  {
    key: "endDate",
    label: "End date property",
    description: "Frontmatter key for the ISO 8601 end date (YYYY-MM-DD).",
  },
  {
    key: "progress",
    label: "Progress property",
    description: "Frontmatter key for project completion percentage (0–100).",
  },
  {
    key: "owner",
    label: "Owner property",
    description: "Frontmatter key for the project owner or lead.",
  },
  {
    key: "tags",
    label: "Tags property",
    description: "Frontmatter key for project tags.",
  },
];

export class ProjectForgeSettingTab extends PluginSettingTab {
  private readonly plugin: ProjectForgePlugin;

  constructor(app: App, plugin: ProjectForgePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("project-forge-settings");

    this.renderGeneralSection(containerEl);
    this.renderVaultScopeSection(containerEl);
    this.renderTemplatesSection(containerEl);
    this.renderDefaultsSection(containerEl);
    this.renderPortfolioSection(containerEl);
    this.renderBoardAndCalendarSection(containerEl);
    this.renderExternalIntegrationsSection(containerEl);
    this.renderKnowledgeAutomationSection(containerEl);
    this.renderPropertyMappingSection(containerEl);
    this.renderMaintenanceSection(containerEl);
  }

  private renderPortfolioSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Portfolio & Workflows").setHeading();

    new Setting(containerEl)
      .setName("Custom project categories")
      .setDesc(
        "Optional comma-separated list of portfolio categories (e.g. Product, Research, Operations). Projects can also use any ad-hoc category in YAML frontmatter.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Product, Operations, Research")
          .setValue(this.plugin.settings.availableCategories.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.availableCategories = parseOptionList(value);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Custom status workflow")
      .setDesc(
        "One status per line in format `status | phase | nextStatus1, nextStatus2`. Phases: planned, active, paused, completed, archived. Drives portfolio KPIs and one-click workflow transitions.",
      )
      .addTextArea((text) =>
        text
          .setPlaceholder(
            "planned | planned | active\nactive | active | on-hold, completed\non-hold | paused | active\ncompleted | completed | archived\narchived | archived",
          )
          .setValue(
            formatStatusWorkflowSpec(this.plugin.settings.statusWorkflow),
          )
          .onChange(async (value) => {
            this.plugin.settings.statusWorkflow = parseStatusWorkflowSpec(
              value,
              this.plugin.settings.availableStatuses,
            );
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Upcoming milestones window (days)")
      .setDesc(
        "Number of days ahead included in Portfolio Upcoming Milestones alerts (1–365).",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.max = "365";
        text
          .setValue(String(this.plugin.settings.portfolioUpcomingWindowDays))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 365) {
              this.plugin.settings.portfolioUpcomingWindowDays = parsed;
              await this.plugin.saveSettings();
            }
          });
      });

    if (this.plugin.settings.savedPortfolioFilters.length > 0) {
      new Setting(containerEl)
        .setName("Saved portfolio filters")
        .setDesc(
          `You have ${this.plugin.settings.savedPortfolioFilters.length} saved portfolio filter preset(s).`,
        )
        .addButton((button) =>
          button.setButtonText("Clear saved filters").onClick(async () => {
            this.plugin.settings.savedPortfolioFilters = [];
            await this.plugin.saveSettings();
            new Notice("Cleared all saved portfolio filters.");
            this.display();
          }),
        );
    }
  }

  private renderBoardAndCalendarSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Kanban & Calendar").setHeading();

    new Setting(containerEl)
      .setName("Kanban columns")
      .setDesc(
        "One column per line in format `Title | status` or `Title | status | wipLimit`. Supported statuses: todo, in-progress, blocked, done, cancelled. Duplicate statuses are ignored so tasks never duplicate.",
      )
      .addTextArea((text) =>
        text
          .setPlaceholder(
            "To Do | todo\nIn Progress | in-progress | 5\nBlocked | blocked\nDone | done",
          )
          .setValue(formatKanbanColumnSpec(this.plugin.settings.kanbanColumns))
          .onChange(async (value) => {
            this.plugin.settings.kanbanColumns = parseKanbanColumnSpec(value);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Calendar week start")
      .setDesc(
        "First day of the week displayed in Monthly and Weekly calendars.",
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("monday", "Monday")
          .addOption("sunday", "Sunday")
          .setValue(this.plugin.settings.calendarWeekStart)
          .onChange(async (value) => {
            this.plugin.settings.calendarWeekStart = value as CalendarWeekStart;
            await this.plugin.saveSettings();
          }),
      );
  }

  private rebuildDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleDebouncedRebuild(): void {
    if (this.rebuildDebounceTimer !== null) {
      clearTimeout(this.rebuildDebounceTimer);
    }
    this.rebuildDebounceTimer = setTimeout(() => {
      this.rebuildDebounceTimer = null;
      void this.plugin.saveSettings(true);
    }, 400);
  }

  private renderGeneralSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("General").setHeading();

    new Setting(containerEl)
      .setName("Interface language")
      .setDesc(
        "Choose the UI language or follow Obsidian's configured locale automatically.",
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("auto", "Auto (Obsidian locale)")
          .addOption("en", "English")
          .addOption("pt-BR", "Português (Brasil)")
          .addOption("es", "Español")
          .setValue(this.plugin.settings.language)
          .onChange(async (value) => {
            this.plugin.settings.language = value as
              | "auto"
              | "en"
              | "pt-BR"
              | "es";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Obsidian Tasks emoji compatibility")
      .setDesc(
        "Read and parse Obsidian Tasks emoji tokens (📅, 🛫, ✅, ⏫, 🔁) in addition to Dataview inline fields.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.obsidianTasksCompat)
          .onChange(async (value) => {
            this.plugin.settings.obsidianTasksCompat = value;
            await this.plugin.saveSettings(true);
          }),
      );

    new Setting(containerEl)
      .setName("Open Project Forge on startup")
      .setDesc(
        "Automatically open the Project Forge Portfolio view when Obsidian finishes loading.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.openViewOnStartup)
          .onChange(async (value) => {
            this.plugin.settings.openViewOnStartup = value;
            await this.plugin.saveSettings();
          }),
      );
  }

  private renderVaultScopeSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Vault scope").setHeading();

    new Setting(containerEl)
      .setName("Managed folders")
      .setDesc(
        "Optional vault-relative folders (one per line or comma-separated) that Project Forge scans. Leave empty to recognize opted-in project notes anywhere in the vault.",
      )
      .addTextArea((text) =>
        text
          .setPlaceholder("Projects\nWork/Initiatives")
          .setValue(this.plugin.settings.managedFolders.join("\n"))
          .onChange((value) => {
            this.plugin.settings.managedFolders = parseFolderList(value);
            this.scheduleDebouncedRebuild();
          }),
      );

    new Setting(containerEl)
      .setName("Excluded folders")
      .setDesc(
        "Vault-relative folders (one per line or comma-separated) that Project Forge will always ignore.",
      )
      .addTextArea((text) =>
        text
          .setPlaceholder("Templates\nArchive")
          .setValue(this.plugin.settings.excludedFolders.join("\n"))
          .onChange((value) => {
            this.plugin.settings.excludedFolders = parseFolderList(value);
            this.scheduleDebouncedRebuild();
          }),
      );

    new Setting(containerEl)
      .setName("Default new project folder")
      .setDesc(
        "Root folder where new projects are created (default: Projects). You can rename or change this folder anytime.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Projects")
          .setValue(this.plugin.settings.defaultProjectFolder)
          .onChange(async (value) => {
            this.plugin.settings.defaultProjectFolder =
              normalizeFolderPath(value);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Create dedicated folder per project")
      .setDesc(
        "Creates each new project inside <Root Folder>/<Project Name>/<Project Name>.md.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.createProjectDedicatedFolder)
          .onChange(async (value) => {
            this.plugin.settings.createProjectDedicatedFolder = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Create auxiliary project subfolders")
      .setDesc(
        "Automatically create auxiliary subfolders inside each new project folder.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.createProjectSubfolders)
          .onChange(async (value) => {
            this.plugin.settings.createProjectSubfolders = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Auxiliary project subfolders")
      .setDesc(
        "Comma-separated subfolder names created inside each project folder (default: meetings, analysis, references, documentation).",
      )
      .addText((text) =>
        text
          .setPlaceholder("meetings, analysis, references, documentation")
          .setValue(this.plugin.settings.projectSubfolders.join(", "))
          .onChange(async (value) => {
            const parsed = parseOptionList(value)
              .map(normalizeFolderPath)
              .filter((s) => s.length > 0);
            if (parsed.length > 0) {
              this.plugin.settings.projectSubfolders = parsed;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Project type value")
      .setDesc(
        "Value of the mapped type property used to recognize a Markdown note as a project.",
      )
      .addText((text) =>
        text
          .setPlaceholder("project")
          .setValue(this.plugin.settings.projectTypeValue)
          .onChange(async (value) => {
            const trimmed = value.trim();
            if (trimmed.length === 0) {
              return;
            }
            this.plugin.settings.projectTypeValue = trimmed;
            await this.plugin.saveSettings(true);
          }),
      );
  }

  private renderTemplatesSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Project templates").setHeading();

    new Setting(containerEl)
      .setName("Default template")
      .setDesc("Template pre-selected in the New Project Wizard.")
      .addDropdown((dropdown) => {
        for (const tpl of BUILTIN_PROJECT_TEMPLATES) {
          dropdown.addOption(tpl.id, tpl.name);
        }
        if (this.plugin.settings.customTemplatePath.length > 0) {
          dropdown.addOption("custom", "Custom template note");
        }
        dropdown
          .setValue(this.plugin.settings.defaultTemplateId)
          .onChange(async (value) => {
            this.plugin.settings.defaultTemplateId = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Custom template note path")
      .setDesc(
        "Optional vault-relative path to a Markdown template note (e.g. Templates/Project Template.md). Supports {{project_name}}, {{description}}, {{status}}, {{priority}}, {{start_date}}, {{end_date}}, {{owner}}.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Templates/Project.md")
          .setValue(this.plugin.settings.customTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.customTemplatePath =
              normalizeFolderPath(value);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Custom meeting note template")
      .setDesc(
        "Optional vault-relative path to a Meeting note template. Leave blank to use the built-in Meeting template.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Templates/(TEMPLATE)_Meeting.md")
          .setValue(this.plugin.settings.customMeetingTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.customMeetingTemplatePath =
              normalizeFolderPath(value);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Custom analysis note template")
      .setDesc(
        "Optional vault-relative path to an Analysis note template. Leave blank to use the built-in Analysis template.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Templates/(TEMPLATE)_Analysis.md")
          .setValue(this.plugin.settings.customAnalysisTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.customAnalysisTemplatePath =
              normalizeFolderPath(value);
            await this.plugin.saveSettings();
          }),
      );
  }

  private renderDefaultsSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Project defaults").setHeading();

    new Setting(containerEl)
      .setName("Available statuses")
      .setDesc("Comma-separated list of project statuses.")
      .addText((text) =>
        text
          .setPlaceholder("planned, active, on-hold, completed, archived")
          .setValue(this.plugin.settings.availableStatuses.join(", "))
          .onChange(async (value) => {
            const parsed = parseOptionList(value);
            if (parsed.length === 0) {
              return;
            }
            this.plugin.settings.availableStatuses = parsed;
            if (!parsed.includes(this.plugin.settings.defaultStatus)) {
              this.plugin.settings.defaultStatus = parsed[0] ?? "planned";
            }
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default status")
      .setDesc("Initial status applied when creating a new project.")
      .addDropdown((dropdown) => {
        for (const status of this.plugin.settings.availableStatuses) {
          dropdown.addOption(status, status);
        }
        dropdown
          .setValue(this.plugin.settings.defaultStatus)
          .onChange(async (value) => {
            this.plugin.settings.defaultStatus = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Available priorities")
      .setDesc("Comma-separated list of project priority levels.")
      .addText((text) =>
        text
          .setPlaceholder("low, medium, high, critical")
          .setValue(this.plugin.settings.availablePriorities.join(", "))
          .onChange(async (value) => {
            const parsed = parseOptionList(value);
            if (parsed.length === 0) {
              return;
            }
            this.plugin.settings.availablePriorities = parsed;
            if (!parsed.includes(this.plugin.settings.defaultPriority)) {
              this.plugin.settings.defaultPriority = parsed[0] ?? "medium";
            }
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default priority")
      .setDesc("Initial priority applied when creating a new project.")
      .addDropdown((dropdown) => {
        for (const priority of this.plugin.settings.availablePriorities) {
          dropdown.addOption(priority, priority);
        }
        dropdown
          .setValue(this.plugin.settings.defaultPriority)
          .onChange(async (value) => {
            this.plugin.settings.defaultPriority = value;
            await this.plugin.saveSettings();
          });
      });
  }

  private renderExternalIntegrationsSection(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("External Integrations (Optional)")
      .setDesc(
        "Project Forge is 100% offline-first. External links work offline without enabling adapters. Credentials are kept in session memory only and are never saved to Markdown or data.json.",
      )
      .setHeading();

    new Setting(containerEl)
      .setName("Enable optional external integrations")
      .setDesc(
        "Master opt-in switch for live integration adapters (GitHub, GitLab, Google Drive, SharePoint, Planner, Teams). Each adapter still requires independent activation and explicit consent.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.externalIntegrationsEnabled)
          .onChange(async (value) => {
            this.plugin.settings.externalIntegrationsEnabled = value;
            if (!value) {
              this.plugin.credentialStore.clearAll();
            }
            await this.plugin.saveSettings();
            this.display();
          }),
      );

    const adapters = this.plugin.integrationRegistry.getAllAdapters();
    const activeAdapters = adapters.filter((adapter) => {
      const cfg = this.plugin.integrationRegistry.getAdapterConfig(adapter.id);
      return cfg.enabled && cfg.consentGranted;
    });

    new Setting(containerEl)
      .setName("Manage External Links & Adapters")
      .setDesc(
        `${activeAdapters.length} of ${adapters.length} adapter(s) independently enabled with explicit consent.`,
      )
      .addButton((button) =>
        button.setButtonText("Open Integrations View").onClick(() => {
          void this.plugin.openIntegrationsView(undefined, "adapters");
        }),
      );

    if (activeAdapters.length > 0) {
      new Setting(containerEl)
        .setName("Revoke all integration consents")
        .setDesc(
          "Revokes explicit consent for all adapters and wipes all session tokens from memory.",
        )
        .addButton((button) =>
          button
            .setButtonText("Revoke all")
            .setWarning()
            .onClick(async () => {
              const updated = { ...this.plugin.settings.integrationConfigs };
              for (const [id, cfg] of Object.entries(updated)) {
                updated[id] = {
                  ...cfg,
                  consentGranted: false,
                  consentGrantedAt: null,
                  permissions: [],
                };
              }
              this.plugin.settings.integrationConfigs = updated;
              this.plugin.credentialStore.clearAll();
              await this.plugin.saveSettings();
              new Notice(
                "Revoked all integration consents and cleared session tokens.",
              );
              this.display();
            }),
        );
    }
  }

  private renderKnowledgeAutomationSection(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("Knowledge Automation (Optional)")
      .setDesc(
        "Strictly optional, 100% local and offline-first automation. Disabled by default with zero dependency for core features.",
      )
      .setHeading();

    new Setting(containerEl)
      .setName("Enable Knowledge Automation")
      .setDesc(
        "Activates local heuristics for meeting action extraction, task suggestions, Markdown status summaries, and note relationship suggestions. Never sends data over the network.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.knowledgeAutomationEnabled)
          .onChange(async (value) => {
            this.plugin.settings.knowledgeAutomationEnabled = value;
            await this.plugin.saveSettings();
            this.display();
          }),
      );

    if (!this.plugin.settings.knowledgeAutomationEnabled) {
      return;
    }

    new Setting(containerEl)
      .setName("Meeting action-item extraction")
      .setDesc(
        "Detect unchecked action items in linked meeting notes for 1-click task import.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(
            this.plugin.settings.automationFeatures.meetingActionExtraction,
          )
          .onChange(async (value) => {
            this.plugin.settings.automationFeatures.meetingActionExtraction =
              value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Rule-based task suggestions")
      .setDesc(
        "Suggest follow-up tasks from urgent milestones, open high risks, critical issues, overdue lab tests, and note checklists.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.automationFeatures.taskSuggestions)
          .onChange(async (value) => {
            this.plugin.settings.automationFeatures.taskSuggestions = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Automated status summaries")
      .setDesc(
        "Generate executive Markdown status summaries ready to copy or save in documentation/.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.automationFeatures.statusSummaries)
          .onChange(async (value) => {
            this.plugin.settings.automationFeatures.statusSummaries = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Relationship suggestions")
      .setDesc(
        "Suggest unlinked vault notes related to a project based on shared tags, wikilinks, and keywords.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(
            this.plugin.settings.automationFeatures.relationshipSuggestions,
          )
          .onChange(async (value) => {
            this.plugin.settings.automationFeatures.relationshipSuggestions =
              value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Status summary window (days)")
      .setDesc(
        "Number of recent days highlighted in automated status summaries (1–365, default 14).",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.max = "365";
        text
          .setValue(String(this.plugin.settings.automationSummaryWindowDays))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 365) {
              this.plugin.settings.automationSummaryWindowDays = parsed;
              await this.plugin.saveSettings();
            }
          });
      });
  }

  private renderPropertyMappingSection(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("YAML property mappings")
      .setDesc(
        "Map Project Forge fields to your existing YAML frontmatter keys. Keys must be unique and valid YAML identifiers.",
      )
      .setHeading();

    for (const field of PROPERTY_FIELDS) {
      new Setting(containerEl)
        .setName(field.label)
        .setDesc(field.description)
        .addText((text) => {
          text
            .setPlaceholder(DEFAULT_PROPERTY_MAPPING[field.key])
            .setValue(this.plugin.settings.propertyMapping[field.key]);

          text.inputEl.addEventListener("blur", () => {
            const candidate = text.getValue().trim();
            if (!isValidYamlKey(candidate)) {
              new Notice(
                `Invalid YAML property name "${candidate}". Reverted to "${this.plugin.settings.propertyMapping[field.key]}".`,
              );
              text.setValue(this.plugin.settings.propertyMapping[field.key]);
              return;
            }

            const nextMapping: PropertyMapping = {
              ...this.plugin.settings.propertyMapping,
              [field.key]: candidate,
            };
            const validation = validatePropertyMapping(nextMapping);
            if (!validation.valid) {
              new Notice(
                validation.errors[0] ??
                  "Duplicate or invalid YAML property mapping.",
              );
              text.setValue(this.plugin.settings.propertyMapping[field.key]);
              return;
            }

            if (candidate !== this.plugin.settings.propertyMapping[field.key]) {
              this.plugin.settings.propertyMapping = nextMapping;
              void this.plugin.saveSettings(true);
            }
          });
        });
    }
  }

  private renderMaintenanceSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Reset").setHeading();

    new Setting(containerEl)
      .setName("Reset plugin settings")
      .setDesc(
        "Restore all Project Forge settings and YAML property mappings to defaults. Does not modify any Markdown files.",
      )
      .addButton((button) =>
        button
          .setButtonText("Reset to defaults")
          .setWarning()
          .onClick(async () => {
            this.plugin.settings = createDefaultSettings();
            await this.plugin.saveSettings(true);
            new Notice("Project Forge settings restored to defaults.");
            this.display();
          }),
      );
  }
}
