import { addIcon, Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import { KnowledgeAutomationService } from "./automation/KnowledgeAutomationService";
import { AdvancedPmService } from "./core/AdvancedPmService";
import { serializeProjectCanvas } from "./core/CanvasExporter";
import { EventBus } from "./core/EventBus";
import {
  exportGanttToMermaid,
  exportProjectsToCsv,
  exportToIcs,
} from "./core/ExportEngine";
import { generateObsidianBaseYaml } from "./core/ObsidianInterop";
import { KnowledgeService } from "./core/KnowledgeService";
import { MilestoneService } from "./core/MilestoneService";
import { ProjectIndexer } from "./core/ProjectIndexer";
import { ProjectService } from "./core/ProjectService";
import { TaskService } from "./core/TaskService";
import { formatTimerClock, TimerService } from "./core/TimerService";
import { createBuiltInIntegrationAdapters } from "./integrations/adapters";
import { createExtendedIntegrationAdapters } from "./integrations/ExtendedAdapters";
import { CredentialStore } from "./integrations/CredentialStore";
import { ExternalLinkService } from "./integrations/ExternalLinkService";
import { IntegrationRegistry } from "./integrations/IntegrationAdapter";
import type {
  DecisionRecord,
  ExternalLinkRecord,
  IssueRecord,
  LabTestRecord,
  MilestoneRecord,
  ProjectForgeSettings,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "./models/types";
import { setActiveLocale } from "./i18n";
import { createDefaultSettings, normalizeSettings } from "./settings/defaults";
import { ProjectForgeSettingTab } from "./settings/SettingsTab";
import { FrontmatterRepository } from "./storage/FrontmatterRepository";
import { MarkdownRepository } from "./storage/MarkdownRepository";
import {
  PROJECT_FORGE_ICON_ID,
  PROJECT_FORGE_ICON_SVG,
} from "./utils/icons";
import {
  AdvancedPmView,
  PROJECT_ADVANCED_PM_VIEW_TYPE,
  type AdvancedPmTab,
} from "./views/AdvancedPmView";
import {
  AutomationView,
  PROJECT_AUTOMATION_VIEW_TYPE,
  type AutomationTab,
} from "./views/AutomationView";
import { CalendarView, PROJECT_CALENDAR_VIEW_TYPE } from "./views/CalendarView";
import { ChangeLogModal } from "./views/ChangeLogModal";
import { DecisionModal } from "./views/DecisionModal";
import { ExternalLinkModal } from "./views/ExternalLinkModal";
import { GalleryModal } from "./views/GalleryModal";
import { GanttView, PROJECT_GANTT_VIEW_TYPE } from "./views/GanttView";
import {
  IntegrationsView,
  PROJECT_INTEGRATIONS_VIEW_TYPE,
  type IntegrationsTab,
} from "./views/IntegrationsView";
import { IssueModal } from "./views/IssueModal";
import { KanbanView, PROJECT_KANBAN_VIEW_TYPE } from "./views/KanbanView";
import {
  KnowledgeView,
  PROJECT_KNOWLEDGE_VIEW_TYPE,
  type KnowledgeTab,
} from "./views/KnowledgeView";
import { LabTestModal } from "./views/LabTestModal";
import {
  LinkNoteModal,
  type LinkNoteModalOptions,
} from "./views/LinkNoteModal";
import {
  MilestoneListView,
  PROJECT_MILESTONES_VIEW_TYPE,
} from "./views/MilestoneListView";
import { MilestoneModal } from "./views/MilestoneModal";
import { registerProjectForgeCodeBlock } from "./views/CodeBlockRenderer";
import { MyDayView, PROJECT_MY_DAY_VIEW_TYPE } from "./views/MyDayView";
import { QuickCaptureModal } from "./views/QuickCaptureModal";
import { VaultDoctorModal } from "./views/VaultDoctorModal";
import { MoveRelatedNotesModal } from "./views/MoveRelatedNotesModal";
import {
  PortfolioView,
  PROJECT_PORTFOLIO_VIEW_TYPE,
  type PortfolioTab,
} from "./views/PortfolioView";
import { QuickNoteModal, type QuickNoteMode } from "./views/QuickNoteModal";
import {
  PROJECT_DASHBOARD_VIEW_TYPE,
  ProjectDashboardView,
} from "./views/ProjectDashboardView";
import {
  PROJECT_EXPLORER_ICON,
  PROJECT_EXPLORER_VIEW_TYPE,
  ProjectExplorerView,
} from "./views/ProjectExplorerView";
import {
  PROJECT_FORGE_VIEW_TYPE,
  ProjectForgeView,
} from "./views/ProjectForgeView";
import { ProjectModal } from "./views/ProjectModal";
import { RiskModal } from "./views/RiskModal";
import { PROJECT_TASKS_VIEW_TYPE, TaskListView } from "./views/TaskListView";
import { TaskModal, type TaskModalOptions } from "./views/TaskModal";

export type ViewPlacement = "tab" | "sidebar";

export default class ProjectForgePlugin extends Plugin {
  settings: ProjectForgeSettings = createDefaultSettings();
  eventBus: EventBus = new EventBus();
  repository!: FrontmatterRepository;
  markdownRepository!: MarkdownRepository;
  projectIndexer!: ProjectIndexer;
  projectService!: ProjectService;
  taskService!: TaskService;
  milestoneService!: MilestoneService;
  knowledgeService!: KnowledgeService;
  advancedPmService!: AdvancedPmService;
  credentialStore!: CredentialStore;
  externalLinkService!: ExternalLinkService;
  integrationRegistry!: IntegrationRegistry;
  knowledgeAutomationService!: KnowledgeAutomationService;
  timerService!: TimerService;
  private timerStatusBarEl: HTMLElement | null = null;
  private readonly pendingFileIndexTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private hasHandledInitialMetadataResolve = false;

  async onload(): Promise<void> {
    await this.loadSettings();

    addIcon(PROJECT_FORGE_ICON_ID, PROJECT_FORGE_ICON_SVG);

    this.eventBus = new EventBus();
    this.repository = new FrontmatterRepository(this.app);
    this.markdownRepository = new MarkdownRepository(this.app);
    this.projectIndexer = new ProjectIndexer(
      this.repository,
      this.eventBus,
      () => this.settings,
    );
    this.projectService = new ProjectService(
      this.repository,
      this.projectIndexer,
      this.eventBus,
      () => this.settings,
    );
    this.taskService = new TaskService(
      this.markdownRepository,
      this.projectIndexer,
      () => this.settings,
    );
    this.milestoneService = new MilestoneService(
      this.markdownRepository,
      this.projectIndexer,
    );
    this.knowledgeService = new KnowledgeService(
      this.repository,
      this.markdownRepository,
      this.projectIndexer,
      () => this.settings,
    );
    this.advancedPmService = new AdvancedPmService(
      this.repository,
      this.markdownRepository,
      this.projectIndexer,
      () => this.settings,
    );
    this.credentialStore = new CredentialStore();
    this.externalLinkService = new ExternalLinkService(
      this.markdownRepository,
      this.projectIndexer,
    );
    this.integrationRegistry = new IntegrationRegistry(
      () => this.settings,
      this.credentialStore,
    );
    for (const adapter of [
      ...createBuiltInIntegrationAdapters(),
      ...createExtendedIntegrationAdapters(),
    ]) {
      this.integrationRegistry.register(adapter);
    }
    this.knowledgeAutomationService = new KnowledgeAutomationService(
      this.repository,
      this.projectIndexer,
      this.knowledgeService,
      this.taskService,
      () => this.settings,
    );
    this.timerStatusBarEl = this.addStatusBarItem();
    this.timerStatusBarEl.addClass("project-forge-timer-status");
    this.timerStatusBarEl.addEventListener("click", () => {
      void this.stopActiveTimer();
    });
    this.timerService = new TimerService(this.taskService, (state, elapsedSec) => {
      if (!this.timerStatusBarEl) return;
      if (!state) {
        this.timerStatusBarEl.setText("");
        return;
      }
      this.timerStatusBarEl.setText(
        `⏱ ${state.taskTitle.slice(0, 24)} · ${formatTimerClock(elapsedSec)}`,
      );
    });

    this.registerView(
      PROJECT_FORGE_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new ProjectForgeView(leaf, this),
    );
    this.registerView(
      PROJECT_EXPLORER_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new ProjectExplorerView(leaf, this),
    );
    this.registerView(
      PROJECT_PORTFOLIO_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new PortfolioView(leaf, this),
    );
    this.registerView(
      PROJECT_DASHBOARD_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new ProjectDashboardView(leaf, this),
    );
    this.registerView(
      PROJECT_TASKS_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new TaskListView(leaf, this),
    );
    this.registerView(
      PROJECT_MILESTONES_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new MilestoneListView(leaf, this),
    );
    this.registerView(
      PROJECT_GANTT_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new GanttView(leaf, this),
    );
    this.registerView(
      PROJECT_KANBAN_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new KanbanView(leaf, this),
    );
    this.registerView(
      PROJECT_CALENDAR_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new CalendarView(leaf, this),
    );
    this.registerView(
      PROJECT_KNOWLEDGE_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new KnowledgeView(leaf, this),
    );
    this.registerView(
      PROJECT_ADVANCED_PM_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new AdvancedPmView(leaf, this),
    );
    this.registerView(
      PROJECT_INTEGRATIONS_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new IntegrationsView(leaf, this),
    );
    this.registerView(
      PROJECT_AUTOMATION_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new AutomationView(leaf, this),
    );
    this.registerView(
      PROJECT_MY_DAY_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new MyDayView(leaf, this),
    );
    registerProjectForgeCodeBlock(this);

    this.addRibbonIcon(PROJECT_EXPLORER_ICON, "Open Project Explorer", () => {
      void this.openProjectExplorer();
    });

    this.addCommand({
      id: "open-project-explorer",
      name: "Open Project Explorer",
      callback: () => {
        void this.openProjectExplorer();
      },
    });

    this.addCommand({
      id: "open-portfolio-view",
      name: "Open Portfolio Dashboard",
      callback: () => {
        void this.openPortfolioView("overview");
      },
    });

    this.addCommand({
      id: "open-portfolio-timeline",
      name: "Open Portfolio Timeline",
      callback: () => {
        void this.openPortfolioView("timeline");
      },
    });

    this.addCommand({
      id: "open-advanced-pm-view",
      name: "Open Project Control (WBS, Risks, Reports)",
      callback: () => {
        void this.openAdvancedPmView();
      },
    });

    this.addCommand({
      id: "open-reports-view",
      name: "Open Project Reports",
      callback: () => {
        void this.openAdvancedPmView(undefined, "reports");
      },
    });

    this.addCommand({
      id: "open-project-dashboard",
      name: "Open Project Dashboard",
      callback: () => {
        void this.openProjectDashboard();
      },
    });

    this.addCommand({
      id: "open-gantt-view",
      name: "Open Gantt Chart",
      callback: () => {
        void this.openGanttView();
      },
    });

    this.addCommand({
      id: "open-kanban-view",
      name: "Open Kanban Board",
      callback: () => {
        void this.openKanbanView();
      },
    });

    this.addCommand({
      id: "open-calendar-view",
      name: "Open Calendar",
      callback: () => {
        void this.openCalendarView();
      },
    });

    this.addCommand({
      id: "open-knowledge-view",
      name: "Open Knowledge Hub",
      callback: () => {
        void this.openKnowledgeView();
      },
    });

    this.addCommand({
      id: "open-task-list",
      name: "Open Tasks",
      callback: () => {
        void this.openTaskListView();
      },
    });

    this.addCommand({
      id: "open-milestone-list",
      name: "Open Milestones",
      callback: () => {
        void this.openMilestoneListView();
      },
    });

    this.addCommand({
      id: "create-new-project",
      name: "Create new project",
      callback: () => {
        this.openNewProjectWizard();
      },
    });

    this.addCommand({
      id: "create-new-task",
      name: "Create new task",
      callback: () => {
        this.openNewTaskModal();
      },
    });

    this.addCommand({
      id: "create-new-milestone",
      name: "Create new milestone",
      callback: () => {
        this.openNewMilestoneModal();
      },
    });

    this.addCommand({
      id: "link-note-to-project",
      name: "Link note to project",
      callback: () => {
        this.openLinkNoteModal();
      },
    });

    this.addCommand({
      id: "record-decision",
      name: "Record project decision",
      callback: () => {
        this.openNewDecisionModal();
      },
    });

    this.addCommand({
      id: "add-project-risk",
      name: "Add project risk",
      callback: () => {
        this.openNewRiskModal();
      },
    });

    this.addCommand({
      id: "log-project-issue",
      name: "Log project issue",
      callback: () => {
        this.openNewIssueModal();
      },
    });

    this.addCommand({
      id: "open-integrations-view",
      name: "Open External Links & Integrations",
      callback: () => {
        void this.openIntegrationsView();
      },
    });

    this.addCommand({
      id: "add-external-link",
      name: "Add external link to project",
      callback: () => {
        this.openNewExternalLinkModal();
      },
    });

    this.addCommand({
      id: "create-meeting-note",
      name: "Create project meeting note",
      callback: () => {
        this.openQuickNoteModal("meeting");
      },
    });

    this.addCommand({
      id: "create-analysis-note",
      name: "Create project analysis note",
      callback: () => {
        this.openQuickNoteModal("analysis");
      },
    });

    this.addCommand({
      id: "add-lab-test",
      name: "Add laboratory test code",
      callback: () => {
        this.openNewLabTestModal();
      },
    });

    this.addCommand({
      id: "organize-related-notes",
      name: "Find and move related notes into project folder",
      callback: () => {
        const firstProject = this.projectService.getProjects()[0];
        if (!firstProject) {
          new Notice("Create a project first before organizing related notes.");
          return;
        }
        this.promptMoveRelatedNotesIfAny(firstProject, true);
      },
    });

    this.addCommand({
      id: "open-automation-view",
      name: "Open Knowledge Automation",
      callback: () => {
        void this.openAutomationView();
      },
    });

    this.addCommand({
      id: "generate-status-summary",
      name: "Generate project status summary",
      callback: () => {
        void this.openAutomationView(undefined, "summary");
      },
    });

    this.addCommand({
      id: "open-my-day-view",
      name: "Open My Day & Weekly Focus",
      callback: () => {
        void this.openMyDayView();
      },
    });

    this.addCommand({
      id: "quick-capture-task",
      name: "Quick capture task (natural syntax)",
      callback: () => {
        this.openQuickCaptureModal();
      },
    });

    this.addCommand({
      id: "export-project-canvas",
      name: "Export project map to Obsidian Canvas (.canvas)",
      callback: () => {
        void this.exportActiveProjectCanvas();
      },
    });

    this.addCommand({
      id: "generate-obsidian-base",
      name: "Generate Obsidian Base (.base) for projects",
      callback: () => {
        void this.generateProjectsObsidianBase();
      },
    });

    this.addCommand({
      id: "run-vault-doctor",
      name: "Run Project Doctor (Vault Audit)",
      callback: () => {
        new VaultDoctorModal(this.app, this).open();
      },
    });

    this.addCommand({
      id: "export-portfolio-ics",
      name: "Export tasks & milestones to iCalendar (.ics)",
      callback: () => {
        void this.exportPortfolioIcs();
      },
    });

    this.addCommand({
      id: "export-portfolio-csv",
      name: "Export portfolio projects to CSV (.csv)",
      callback: () => {
        void this.exportPortfolioCsv();
      },
    });

    this.addCommand({
      id: "copy-mermaid-gantt",
      name: "Copy project Gantt as Mermaid diagram",
      callback: () => {
        void this.copyActiveProjectMermaidGantt();
      },
    });

    this.addCommand({
      id: "stop-active-timer",
      name: "Stop active task timer and log hours",
      callback: () => {
        void this.stopActiveTimer();
      },
    });

    this.addCommand({
      id: "add-gallery-item",
      name: "Add figure or document to project gallery",
      callback: () => {
        this.openAddGalleryItemModal();
      },
    });

    this.addCommand({
      id: "open-project-forge",
      name: "Open Project Forge overview",
      callback: () => {
        void this.activateView("tab");
      },
    });

    this.addCommand({
      id: "rebuild-project-index",
      name: "Rebuild project index",
      callback: () => {
        void this.projectIndexer.rebuildIndex().then((projects) => {
          new Notice(
            `Project Forge indexed ${projects.length} project${projects.length === 1 ? "" : "s"}.`,
          );
        });
      },
    });

    this.addSettingTab(new ProjectForgeSettingTab(this.app, this));
    this.registerVaultWatchers();

    this.app.workspace.onLayoutReady(() => {
      void this.projectIndexer.rebuildIndex();
      if (this.settings.openViewOnStartup) {
        void this.openProjectExplorer();
      }
    });
  }

  onunload(): void {
    this.timerService?.dispose();
    for (const timer of this.pendingFileIndexTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingFileIndexTimers.clear();
    this.credentialStore?.clearAll();
    this.eventBus.clear();
  }

  async loadSettings(): Promise<void> {
    const rawData: unknown = await this.loadData();
    this.settings = normalizeSettings(rawData);
    setActiveLocale(this.settings.language);
  }

  async saveSettings(rebuildIndex = false): Promise<void> {
    this.settings = normalizeSettings(this.settings);
    setActiveLocale(this.settings.language);
    await this.saveData(this.settings);
    if (rebuildIndex && this.projectIndexer) {
      await this.projectIndexer.rebuildIndex();
    }
    this.refreshOpenViews();
  }

  openNewProjectWizard(): void {
    new ProjectModal(this.app, this).open();
  }

  openQuickCaptureModal(): void {
    new QuickCaptureModal(this.app, this).open();
  }

  openAddGalleryItemModal(projectId?: string, onSaved?: () => void): void {
    new GalleryModal(this.app, this, { projectId, onSaved }).open();
  }

  async toggleTaskTimer(task: TaskRecord, usePomodoro = false): Promise<void> {
    if (this.timerService.isRunningFor(task.id)) {
      await this.stopActiveTimer();
      return;
    }
    const pomodoro = usePomodoro ? this.settings.pomodoroFocusMinutes : null;
    await this.timerService.start(task, pomodoro);
    new Notice(`Timer started for "${task.title}".`);
  }

  async stopActiveTimer(): Promise<void> {
    const result = await this.timerService.stop();
    if (!result) {
      new Notice("No active task timer.");
      return;
    }
    new Notice(
      `Stopped timer: logged ${result.loggedHours}h to "${result.taskTitle}".`,
    );
  }

  async openMyDayView(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(PROJECT_MY_DAY_VIEW_TYPE);
    const leaf = existing[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({ type: PROJECT_MY_DAY_VIEW_TYPE, active: true });
    workspace.revealLeaf(leaf);
  }

  async exportActiveProjectCanvas(projectId?: string): Promise<void> {
    const project = projectId
      ? this.projectService.getProjectById(projectId)
      : this.projectService.getProjects()[0] ?? null;
    if (!project) {
      new Notice("No project available to export to Canvas.");
      return;
    }
    const json = serializeProjectCanvas({
      project,
      tasks: this.taskService.getTasksByProject(project.id),
      milestones: this.milestoneService.getMilestonesByProject(project.id),
      decisions: this.knowledgeService.getDecisions(project.id),
      risks: this.advancedPmService.getRisksByProject(project.id),
      relatedNotePaths: project.relatedNotePaths,
    });
    const baseName = `${project.name.replace(/[\\/:*?"<>|]/g, "-")} Map`;
    const folder = project.folderPath;
    const filePath = folder ? `${folder}/${baseName}.canvas` : `${baseName}.canvas`;
    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, json);
    } else {
      await this.app.vault.create(filePath, json);
    }
    new Notice(`Exported Canvas map to ${filePath}`);
  }

  async generateProjectsObsidianBase(): Promise<void> {
    const yaml = generateObsidianBaseYaml(this.settings);
    const folder = this.settings.defaultProjectFolder;
    const filePath = folder
      ? `${folder}/Project Forge.base`
      : "Project Forge.base";
    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, yaml);
    } else {
      await this.app.vault.create(filePath, yaml);
    }
    new Notice(`Generated Obsidian Base at ${filePath}`);
  }

  async exportPortfolioIcs(): Promise<void> {
    const projects = this.projectService.getProjects();
    const byId = new Map(projects.map((p) => [p.id, p]));
    const tasks = projects.flatMap((p) =>
      this.taskService.getTasksByProject(p.id),
    );
    const milestones = projects.flatMap((p) =>
      this.milestoneService.getMilestonesByProject(p.id),
    );
    const ics = exportToIcs("Project Forge", byId, tasks, milestones);
    const folder = this.settings.defaultProjectFolder;
    const filePath = folder
      ? `${folder}/Project Forge.ics`
      : "Project Forge.ics";
    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, ics);
    } else {
      await this.app.vault.create(filePath, ics);
    }
    new Notice(`Exported iCalendar file to ${filePath}`);
  }

  async exportPortfolioCsv(): Promise<void> {
    const projects = this.projectService.getProjects();
    const csv = exportProjectsToCsv(projects);
    const folder = this.settings.defaultProjectFolder;
    const filePath = folder
      ? `${folder}/Project Forge Portfolio.csv`
      : "Project Forge Portfolio.csv";
    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, csv);
    } else {
      await this.app.vault.create(filePath, csv);
    }
    new Notice(`Exported portfolio CSV to ${filePath}`);
  }

  async copyActiveProjectMermaidGantt(projectId?: string): Promise<void> {
    const project = projectId
      ? this.projectService.getProjectById(projectId)
      : this.projectService.getProjects()[0] ?? null;
    if (!project) {
      new Notice("No project available to export as Mermaid Gantt.");
      return;
    }
    const mermaid = exportGanttToMermaid(
      project,
      this.taskService.getTasksByProject(project.id),
      this.milestoneService.getMilestonesByProject(project.id),
    );
    try {
      await navigator.clipboard.writeText(mermaid);
      new Notice(`Copied Mermaid Gantt for "${project.name}" to clipboard.`);
    } catch {
      new Notice("Could not write to clipboard.");
    }
  }

  openEditProjectModal(project: ProjectRecord): void {
    new ProjectModal(this.app, this, { existingProject: project }).open();
  }

  openNewTaskModal(
    projectId?: string,
    extra: Omit<TaskModalOptions, "projectId" | "existingTask"> = {},
  ): void {
    new TaskModal(this.app, this, { projectId, ...extra }).open();
  }

  openEditTaskModal(task: TaskRecord): void {
    new TaskModal(this.app, this, { existingTask: task }).open();
  }

  openNewMilestoneModal(projectId?: string): void {
    new MilestoneModal(this.app, this, { projectId }).open();
  }

  openEditMilestoneModal(milestone: MilestoneRecord): void {
    new MilestoneModal(this.app, this, { existingMilestone: milestone }).open();
  }

  openLinkNoteModal(
    projectId?: string,
    extra: Omit<LinkNoteModalOptions, "projectId"> = {},
  ): void {
    new LinkNoteModal(this.app, this, { projectId, ...extra }).open();
  }

  openNewDecisionModal(projectId?: string): void {
    new DecisionModal(this.app, this, { projectId }).open();
  }

  openEditDecisionModal(decision: DecisionRecord): void {
    new DecisionModal(this.app, this, { existingDecision: decision }).open();
  }

  openNewRiskModal(projectId?: string): void {
    new RiskModal(this.app, this, { projectId }).open();
  }

  openEditRiskModal(risk: RiskRecord): void {
    new RiskModal(this.app, this, { existingRisk: risk }).open();
  }

  openNewIssueModal(projectId?: string): void {
    new IssueModal(this.app, this, { projectId }).open();
  }

  openEditIssueModal(issue: IssueRecord): void {
    new IssueModal(this.app, this, { existingIssue: issue }).open();
  }

  openNewChangeLogModal(projectId?: string): void {
    new ChangeLogModal(this.app, this, { projectId }).open();
  }

  openNewExternalLinkModal(projectId?: string): void {
    new ExternalLinkModal(this.app, this, { projectId }).open();
  }

  openEditExternalLinkModal(link: ExternalLinkRecord): void {
    new ExternalLinkModal(this.app, this, { existingLink: link }).open();
  }

  openNewLabTestModal(projectId?: string): void {
    new LabTestModal(this.app, this, { projectId }).open();
  }

  openEditLabTestModal(labTest: LabTestRecord): void {
    new LabTestModal(this.app, this, { existingLabTest: labTest }).open();
  }

  openQuickNoteModal(mode: QuickNoteMode, projectId?: string): void {
    new QuickNoteModal(this.app, this, { mode, projectId }).open();
  }

  promptMoveRelatedNotesIfAny(
    project: ProjectRecord,
    notifyIfNone = false,
  ): void {
    const candidates = this.projectService.findRelatedUnfiledNotes(project);
    if (candidates.length === 0) {
      if (notifyIfNone) {
        new Notice(`No unfiled vault notes found matching "${project.name}".`);
      }
      return;
    }
    new MoveRelatedNotesModal(this.app, this, {
      project,
      candidates,
    }).open();
  }

  async openProjectExplorer(): Promise<WorkspaceLeaf | null> {
    return this.openPortfolioView("overview");
  }

  async openPortfolioView(tab?: PortfolioTab): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_PORTFOLIO_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_PORTFOLIO_VIEW_TYPE,
        active: true,
        state: tab ? { tab } : {},
      });
    } else if (tab && leaf.view instanceof PortfolioView) {
      leaf.view.setActiveTab(tab);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openProjectDashboard(
    projectId?: string,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_DASHBOARD_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_DASHBOARD_VIEW_TYPE,
        active: true,
        state: projectId ? { projectId } : {},
      });
    } else if (projectId && leaf.view instanceof ProjectDashboardView) {
      leaf.view.setProjectId(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openTaskListView(projectId?: string): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(PROJECT_TASKS_VIEW_TYPE);
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_TASKS_VIEW_TYPE,
        active: true,
        state: { projectId: projectId ?? "all" },
      });
    } else if (projectId && leaf.view instanceof TaskListView) {
      leaf.view.setProjectFilter(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openMilestoneListView(
    projectId?: string,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_MILESTONES_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_MILESTONES_VIEW_TYPE,
        active: true,
        state: { projectId: projectId ?? "all" },
      });
    } else if (projectId && leaf.view instanceof MilestoneListView) {
      leaf.view.setProjectFilter(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openGanttView(projectId?: string): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(PROJECT_GANTT_VIEW_TYPE);
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_GANTT_VIEW_TYPE,
        active: true,
        state: projectId ? { projectId } : {},
      });
    } else if (projectId && leaf.view instanceof GanttView) {
      leaf.view.setProjectId(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openKanbanView(projectId?: string): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(PROJECT_KANBAN_VIEW_TYPE);
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_KANBAN_VIEW_TYPE,
        active: true,
        state: { projectId: projectId ?? "all" },
      });
    } else if (projectId && leaf.view instanceof KanbanView) {
      leaf.view.setProjectFilter(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openCalendarView(projectId?: string): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_CALENDAR_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_CALENDAR_VIEW_TYPE,
        active: true,
        state: { projectId: projectId ?? "all" },
      });
    } else if (projectId && leaf.view instanceof CalendarView) {
      leaf.view.setProjectFilter(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openKnowledgeView(
    projectId?: string,
    tab?: KnowledgeTab,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_KNOWLEDGE_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_KNOWLEDGE_VIEW_TYPE,
        active: true,
        state: {
          ...(projectId ? { projectId } : {}),
          ...(tab ? { tab } : {}),
        },
      });
    } else if (projectId && leaf.view instanceof KnowledgeView) {
      leaf.view.setProjectId(projectId);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openAdvancedPmView(
    projectId?: string,
    tab?: AdvancedPmTab,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_ADVANCED_PM_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_ADVANCED_PM_VIEW_TYPE,
        active: true,
        state: {
          ...(projectId ? { projectId } : {}),
          ...(tab ? { tab } : {}),
        },
      });
    } else if (leaf.view instanceof AdvancedPmView) {
      if (projectId) {
        leaf.view.setProjectId(projectId, tab);
      } else if (tab) {
        leaf.view.setActiveTab(tab);
      }
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openIntegrationsView(
    projectId?: string,
    tab?: IntegrationsTab,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_INTEGRATIONS_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_INTEGRATIONS_VIEW_TYPE,
        active: true,
        state: {
          ...(projectId ? { projectId } : {}),
          ...(tab ? { tab } : {}),
        },
      });
    } else if (leaf.view instanceof IntegrationsView) {
      leaf.view.setFilterState(projectId, tab);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openAutomationView(
    projectId?: string,
    tab?: AutomationTab,
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(
      PROJECT_AUTOMATION_VIEW_TYPE,
    );
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) {
        return null;
      }
      await leaf.setViewState({
        type: PROJECT_AUTOMATION_VIEW_TYPE,
        active: true,
        state: {
          ...(projectId ? { projectId } : {}),
          ...(tab ? { tab } : {}),
        },
      });
    } else if (leaf.view instanceof AutomationView) {
      leaf.view.setFilterState(projectId, tab);
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  /**
   * Reveals an existing Project Forge overview leaf if open, or creates one.
   * Retained for backward compatibility with Phase 0 layouts.
   */
  async activateView(
    placement: ViewPlacement = "tab",
  ): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const existingLeaves = workspace.getLeavesOfType(PROJECT_FORGE_VIEW_TYPE);
    let leaf: WorkspaceLeaf | null = existingLeaves[0] ?? null;

    if (!leaf) {
      leaf =
        placement === "sidebar"
          ? workspace.getRightLeaf(false)
          : workspace.getLeaf("tab");

      if (!leaf) {
        return null;
      }

      await leaf.setViewState({
        type: PROJECT_FORGE_VIEW_TYPE,
        active: true,
      });
    }

    await workspace.revealLeaf(leaf);
    return leaf;
  }

  /**
   * Refreshes all currently open Project Forge views after settings changes.
   */
  refreshOpenViews(): void {
    const { workspace } = this.app;

    for (const leaf of workspace.getLeavesOfType(PROJECT_FORGE_VIEW_TYPE)) {
      if (leaf.view instanceof ProjectForgeView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_EXPLORER_VIEW_TYPE)) {
      if (leaf.view instanceof ProjectExplorerView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_PORTFOLIO_VIEW_TYPE)) {
      if (leaf.view instanceof PortfolioView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_DASHBOARD_VIEW_TYPE)) {
      if (leaf.view instanceof ProjectDashboardView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_TASKS_VIEW_TYPE)) {
      if (leaf.view instanceof TaskListView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(
      PROJECT_MILESTONES_VIEW_TYPE,
    )) {
      if (leaf.view instanceof MilestoneListView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_GANTT_VIEW_TYPE)) {
      if (leaf.view instanceof GanttView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_KANBAN_VIEW_TYPE)) {
      if (leaf.view instanceof KanbanView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_CALENDAR_VIEW_TYPE)) {
      if (leaf.view instanceof CalendarView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(PROJECT_KNOWLEDGE_VIEW_TYPE)) {
      if (leaf.view instanceof KnowledgeView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(
      PROJECT_ADVANCED_PM_VIEW_TYPE,
    )) {
      if (leaf.view instanceof AdvancedPmView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(
      PROJECT_INTEGRATIONS_VIEW_TYPE,
    )) {
      if (leaf.view instanceof IntegrationsView) {
        leaf.view.refresh();
      }
    }
    for (const leaf of workspace.getLeavesOfType(
      PROJECT_AUTOMATION_VIEW_TYPE,
    )) {
      if (leaf.view instanceof AutomationView) {
        leaf.view.refresh();
      }
    }
  }

  private scheduleFileReindex(file: TFile, contentOnly: boolean): void {
    const key = file.path;
    const existing = this.pendingFileIndexTimers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.pendingFileIndexTimers.delete(key);
      if (contentOnly) {
        void this.projectIndexer.indexFileContent(file);
      } else {
        void this.projectIndexer.indexFile(file);
      }
    }, 120);
    this.pendingFileIndexTimers.set(key, timer);
  }

  private registerVaultWatchers(): void {
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scheduleFileReindex(file, false);
        }
      }),
    );

    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        if (!this.hasHandledInitialMetadataResolve) {
          this.hasHandledInitialMetadataResolve = true;
          void this.projectIndexer.rebuildIndex();
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scheduleFileReindex(file, true);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") {
          const oldTimer = this.pendingFileIndexTimers.get(oldPath);
          if (oldTimer !== undefined) {
            clearTimeout(oldTimer);
            this.pendingFileIndexTimers.delete(oldPath);
          }
          void this.projectIndexer.handleRename(file, oldPath);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          const timer = this.pendingFileIndexTimers.get(file.path);
          if (timer !== undefined) {
            clearTimeout(timer);
            this.pendingFileIndexTimers.delete(file.path);
          }
          this.projectIndexer.removePath(file.path);
        }
      }),
    );
  }
}
