import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type ProjectForgePlugin from "../main";

export const PROJECT_FORGE_VIEW_TYPE = "project-forge-view";
export const PROJECT_FORGE_ICON = "folder-kanban";

/**
 * Project Forge overview hub (kept backward-compatible with Phase 0 workspace
 * layouts). Displays live project, task, and milestone counts with quick actions.
 */
export class ProjectForgeView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_FORGE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Forge";
  }

  getIcon(): string {
    return PROJECT_FORGE_ICON;
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => {
        this.render();
      }),
    );
    this.render();
  }

  async onClose(): Promise<void> {
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    this.render();
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge workspace");

    this.renderHeader(container);
    this.renderQuickActions(container);
    this.renderConfigurationOverview(container);
  }

  private renderHeader(container: HTMLElement): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });

    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_FORGE_ICON);

    const headingWrap = titleGroup.createDiv();
    headingWrap.createEl("h2", {
      text: "Project Forge",
      cls: "project-forge-title",
    });
    headingWrap.createEl("p", {
      text: "Markdown-first, offline-first project management inside Obsidian.",
      cls: "project-forge-subtitle",
    });

    header.createSpan({
      text: `v${this.plugin.manifest.version}`,
      cls: "project-forge-badge",
      attr: { "aria-label": `Plugin version ${this.plugin.manifest.version}` },
    });
  }

  private renderQuickActions(container: HTMLElement): void {
    const projects = this.plugin.projectService.getProjects();
    const activeCount = projects.filter(
      (p) => p.status.toLowerCase() === "active",
    ).length;
    const allTasks = this.plugin.taskService.getAllTasks();
    const openTasks = allTasks.filter(
      (t) => t.status !== "done" && t.status !== "cancelled",
    ).length;
    const allMilestones = this.plugin.milestoneService.getAllMilestones();

    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Workspace overview",
      cls: "project-forge-section-title",
    });

    const stats = card.createDiv({ cls: "project-forge-stat-row" });
    this.addStat(stats, "Indexed projects", String(projects.length));
    this.addStat(stats, "Active projects", String(activeCount));
    this.addStat(stats, "Open tasks", String(openTasks));
    this.addStat(stats, "Milestones", String(allMilestones.length));

    const actions = card.createDiv({ cls: "project-forge-action-row" });

    const createBtn = actions.createEl("button", {
      text: "New project",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    createBtn.addEventListener("click", () => {
      this.plugin.openNewProjectWizard();
    });

    const explorerBtn = actions.createEl("button", {
      text: "Project Explorer",
      attr: { type: "button" },
    });
    explorerBtn.addEventListener("click", () => {
      void this.plugin.openProjectExplorer();
    });

    const portfolioBtn = actions.createEl("button", {
      text: "Portfolio",
      attr: { type: "button" },
    });
    portfolioBtn.addEventListener("click", () => {
      void this.plugin.openPortfolioView();
    });

    const dashboardBtn = actions.createEl("button", {
      text: "Project Dashboard",
      attr: { type: "button" },
    });
    dashboardBtn.addEventListener("click", () => {
      void this.plugin.openProjectDashboard();
    });

    const tasksBtn = actions.createEl("button", {
      text: "Tasks",
      attr: { type: "button" },
    });
    tasksBtn.addEventListener("click", () => {
      void this.plugin.openTaskListView();
    });

    const milestonesBtn = actions.createEl("button", {
      text: "Milestones",
      attr: { type: "button" },
    });
    milestonesBtn.addEventListener("click", () => {
      void this.plugin.openMilestoneListView();
    });

    const ganttBtn = actions.createEl("button", {
      text: "Gantt Chart",
      attr: { type: "button" },
    });
    ganttBtn.addEventListener("click", () => {
      void this.plugin.openGanttView();
    });

    const kanbanBtn = actions.createEl("button", {
      text: "Kanban Board",
      attr: { type: "button" },
    });
    kanbanBtn.addEventListener("click", () => {
      void this.plugin.openKanbanView();
    });

    const calendarBtn = actions.createEl("button", {
      text: "Calendar",
      attr: { type: "button" },
    });
    calendarBtn.addEventListener("click", () => {
      void this.plugin.openCalendarView();
    });

    const knowledgeBtn = actions.createEl("button", {
      text: "Knowledge Hub",
      attr: { type: "button" },
    });
    knowledgeBtn.addEventListener("click", () => {
      void this.plugin.openKnowledgeView();
    });

    const controlBtn = actions.createEl("button", {
      text: "Project Control & Reports",
      attr: { type: "button" },
    });
    controlBtn.addEventListener("click", () => {
      void this.plugin.openAdvancedPmView();
    });

    const integrationsBtn = actions.createEl("button", {
      text: "External Links & Integrations",
      attr: { type: "button" },
    });
    integrationsBtn.addEventListener("click", () => {
      void this.plugin.openIntegrationsView();
    });

    const automationBtn = actions.createEl("button", {
      text: "Knowledge Automation",
      attr: { type: "button" },
    });
    automationBtn.addEventListener("click", () => {
      void this.plugin.openAutomationView();
    });
  }

  private renderConfigurationOverview(container: HTMLElement): void {
    const { settings } = this.plugin;
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Active configuration",
      cls: "project-forge-section-title",
    });

    const grid = card.createEl("dl", { cls: "project-forge-meta-grid" });

    this.addMetaRow(
      grid,
      "Vault scope",
      settings.managedFolders.length > 0
        ? settings.managedFolders.join(", ")
        : "Vault-wide (opted-in project notes)",
    );
    this.addMetaRow(
      grid,
      "Excluded folders",
      settings.excludedFolders.length > 0
        ? settings.excludedFolders.join(", ")
        : "None",
    );
    this.addMetaRow(
      grid,
      "Project identifier",
      `${settings.propertyMapping.type}: ${settings.projectTypeValue} (${settings.propertyMapping.id})`,
    );
    this.addMetaRow(
      grid,
      "Default status & priority",
      `${settings.defaultStatus} · ${settings.defaultPriority}`,
    );

    card.createEl("p", {
      text: "Customize folders, templates, defaults, and YAML property mappings in Obsidian Settings → Project Forge.",
      cls: "project-forge-hint",
    });
  }

  private addStat(parent: HTMLElement, label: string, value: string): void {
    const item = parent.createDiv({ cls: "project-forge-stat" });
    item.createDiv({ text: value, cls: "project-forge-stat-value" });
    item.createDiv({ text: label, cls: "project-forge-stat-label" });
  }

  private addMetaRow(list: HTMLElement, label: string, value: string): void {
    const row = list.createDiv({ cls: "project-forge-meta-row" });
    row.createEl("dt", { text: label, cls: "project-forge-meta-label" });
    row.createEl("dd", { text: value, cls: "project-forge-meta-value" });
  }
}
