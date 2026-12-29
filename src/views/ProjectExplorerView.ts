import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import { getEffectiveProgress } from "../core/ProjectParser";
import type ProjectForgePlugin from "../main";
import type {
  ProjectFilter,
  ProjectRecord,
  ProjectSortField,
  ProjectSortOptions,
} from "../models/types";

import { PROJECT_FORGE_ICON_ID } from "../utils/icons";

export const PROJECT_EXPLORER_VIEW_TYPE = "project-forge-explorer";
export const PROJECT_EXPLORER_ICON = PROJECT_FORGE_ICON_ID;

/**
 * Sidebar Project Explorer view supporting live search, status/priority
 * filtering, sorting, opening project notes, and opening project dashboards.
 */
export class ProjectExplorerView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private filter: ProjectFilter = {
    search: "",
    status: "all",
    priority: "all",
  };
  private sort: ProjectSortOptions = {
    field: "name",
    direction: "asc",
  };

  private listContainerEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_EXPLORER_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Explorer";
  }

  getIcon(): string {
    return PROJECT_EXPLORER_ICON;
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => {
        this.renderProjectList();
      }),
    );
    this.renderShell();
    this.renderProjectList();
  }

  async onClose(): Promise<void> {
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    this.renderShell();
    this.renderProjectList();
  }

  private renderShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-explorer");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Explorer");

    // Top bar
    const header = container.createDiv({
      cls: "project-forge-explorer-header",
    });
    const titleWrap = header.createDiv({ cls: "project-forge-explorer-title" });
    titleWrap.createEl("h3", { text: "Projects" });
    this.countBadgeEl = titleWrap.createSpan({
      cls: "project-forge-badge",
      text: "0",
    });

    const actions = header.createDiv({ cls: "project-forge-explorer-actions" });

    const newBtn = actions.createEl("button", {
      cls: "project-forge-icon-btn mod-cta",
      attr: {
        type: "button",
        "aria-label": "Create new project",
        title: "Create new project",
      },
    });
    setIcon(newBtn, "plus");
    newBtn.addEventListener("click", () => {
      this.plugin.openNewProjectWizard();
    });

    const portfolioBtn = actions.createEl("button", {
      cls: "project-forge-icon-btn",
      attr: {
        type: "button",
        "aria-label": "Open Portfolio Dashboard",
        title: "Open Portfolio Dashboard",
      },
    });
    setIcon(portfolioBtn, "briefcase");
    portfolioBtn.addEventListener("click", () => {
      void this.plugin.openPortfolioView();
    });

    const refreshBtn = actions.createEl("button", {
      cls: "project-forge-icon-btn",
      attr: {
        type: "button",
        "aria-label": "Rebuild project index",
        title: "Rebuild project index",
      },
    });
    setIcon(refreshBtn, "refresh-cw");
    refreshBtn.addEventListener("click", () => {
      void this.plugin.projectIndexer.rebuildIndex();
    });

    // Search & filter controls
    const controls = container.createDiv({
      cls: "project-forge-explorer-controls",
    });

    const searchInput = controls.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search projects, tags, owners...",
        "aria-label": "Search projects",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.renderProjectList();
    });

    const filterRow = controls.createDiv({ cls: "project-forge-filter-row" });

    const statusSelect = filterRow.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter by status" },
    });
    statusSelect.createEl("option", { value: "all", text: "All statuses" });
    for (const status of this.plugin.settings.availableStatuses) {
      statusSelect.createEl("option", { value: status, text: status });
    }
    statusSelect.value = this.filter.status ?? "all";
    statusSelect.addEventListener("change", () => {
      this.filter.status = statusSelect.value;
      this.renderProjectList();
    });

    const prioritySelect = filterRow.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter by priority" },
    });
    prioritySelect.createEl("option", { value: "all", text: "All priorities" });
    for (const priority of this.plugin.settings.availablePriorities) {
      prioritySelect.createEl("option", { value: priority, text: priority });
    }
    prioritySelect.value = this.filter.priority ?? "all";
    prioritySelect.addEventListener("change", () => {
      this.filter.priority = prioritySelect.value;
      this.renderProjectList();
    });

    const sortRow = controls.createDiv({ cls: "project-forge-filter-row" });

    const sortSelect = sortRow.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Sort projects by" },
    });
    const sortOptions: Array<{ value: ProjectSortField; label: string }> = [
      { value: "name", label: "Sort: Name" },
      { value: "status", label: "Sort: Status" },
      { value: "priority", label: "Sort: Priority" },
      { value: "startDate", label: "Sort: Start date" },
      { value: "endDate", label: "Sort: End date" },
      { value: "progress", label: "Sort: Progress" },
      { value: "updated", label: "Sort: Recently updated" },
    ];
    for (const opt of sortOptions) {
      sortSelect.createEl("option", { value: opt.value, text: opt.label });
    }
    sortSelect.value = this.sort.field;
    sortSelect.addEventListener("change", () => {
      this.sort.field = sortSelect.value as ProjectSortField;
      this.renderProjectList();
    });

    const dirBtn = sortRow.createEl("button", {
      cls: "project-forge-icon-btn",
      attr: {
        type: "button",
        "aria-label": "Toggle sort direction",
        title:
          this.sort.direction === "asc"
            ? "Ascending (click to reverse)"
            : "Descending (click to reverse)",
      },
    });
    setIcon(
      dirBtn,
      this.sort.direction === "asc"
        ? "arrow-up-narrow-wide"
        : "arrow-down-wide-narrow",
    );
    dirBtn.addEventListener("click", () => {
      this.sort.direction = this.sort.direction === "asc" ? "desc" : "asc";
      setIcon(
        dirBtn,
        this.sort.direction === "asc"
          ? "arrow-up-narrow-wide"
          : "arrow-down-wide-narrow",
      );
      dirBtn.setAttribute(
        "title",
        this.sort.direction === "asc"
          ? "Ascending (click to reverse)"
          : "Descending (click to reverse)",
      );
      this.renderProjectList();
    });

    this.listContainerEl = container.createDiv({
      cls: "project-forge-explorer-list",
      attr: { role: "list" },
    });
  }

  private renderProjectList(): void {
    const listEl = this.listContainerEl;
    if (!listEl) {
      return;
    }

    listEl.empty();

    const allProjects = this.plugin.projectService.getProjects();
    const visibleProjects = this.plugin.projectService.getProjects(
      this.filter,
      this.sort,
    );

    if (this.countBadgeEl) {
      this.countBadgeEl.setText(
        visibleProjects.length === allProjects.length
          ? String(allProjects.length)
          : `${visibleProjects.length}/${allProjects.length}`,
      );
    }

    if (visibleProjects.length === 0) {
      this.renderEmptyState(listEl, allProjects.length > 0);
      return;
    }

    for (const project of visibleProjects) {
      this.renderProjectItem(listEl, project);
    }
  }

  private renderProjectItem(listEl: HTMLElement, project: ProjectRecord): void {
    const card = listEl.createDiv({
      cls: "project-forge-list-card",
      attr: { role: "listitem" },
    });

    const topRow = card.createDiv({ cls: "project-forge-list-card-top" });
    const titleBtn = topRow.createEl("button", {
      text: project.name,
      cls: "project-forge-list-card-title",
      attr: {
        type: "button",
        title: `Open dashboard for ${project.name}`,
      },
    });
    titleBtn.addEventListener("click", () => {
      void this.plugin.openProjectDashboard(project.id);
    });

    const badges = card.createDiv({ cls: "project-forge-badge-row" });
    badges.createSpan({
      text: project.status,
      cls: `project-forge-pill project-forge-status-${sanitizeCssToken(project.status)}`,
    });
    badges.createSpan({
      text: project.priority,
      cls: `project-forge-pill project-forge-priority-${sanitizeCssToken(project.priority)}`,
    });
    if (project.category) {
      badges.createSpan({
        text: project.category,
        cls: "project-forge-pill project-forge-category-badge",
      });
    }

    const progress = getEffectiveProgress(project);
    if (progress !== null) {
      const progressWrap = card.createDiv({
        cls: "project-forge-progress-compact",
        attr: { "aria-label": `Progress ${progress}%` },
      });
      const track = progressWrap.createDiv({
        cls: "project-forge-progress-track",
      });
      const fill = track.createDiv({ cls: "project-forge-progress-fill" });
      fill.style.width = `${progress}%`;
      progressWrap.createSpan({
        text: `${progress}%`,
        cls: "project-forge-progress-label",
      });
    }

    if (project.startDate || project.endDate || project.owner) {
      const metaParts: string[] = [];
      if (project.startDate || project.endDate) {
        metaParts.push(
          `${project.startDate ?? "—"} → ${project.endDate ?? "—"}`,
        );
      }
      if (project.owner) {
        metaParts.push(project.owner);
      }
      card.createDiv({
        text: metaParts.join(" · "),
        cls: "project-forge-list-card-meta",
      });
    }

    const actions = card.createDiv({ cls: "project-forge-list-card-actions" });

    const dashBtn = actions.createEl("button", {
      text: "Dashboard",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    dashBtn.addEventListener("click", () => {
      void this.plugin.openProjectDashboard(project.id);
    });

    const ganttBtn = actions.createEl("button", {
      text: "Gantt",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    ganttBtn.addEventListener("click", () => {
      void this.plugin.openGanttView(project.id);
    });

    const noteBtn = actions.createEl("button", {
      text: "Open note",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    noteBtn.addEventListener("click", () => {
      void this.plugin.projectService.openProjectNote(project.filePath);
    });

    const editBtn = actions.createEl("button", {
      text: "Edit",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    editBtn.addEventListener("click", () => {
      this.plugin.openEditProjectModal(project);
    });
  }

  private renderEmptyState(
    listEl: HTMLElement,
    hasHiddenProjects: boolean,
  ): void {
    const empty = listEl.createDiv({ cls: "project-forge-empty" });
    if (hasHiddenProjects) {
      empty.createEl("p", {
        text: "No projects match your current search or filters.",
      });
      const clearBtn = empty.createEl("button", {
        text: "Clear filters",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        this.filter = { search: "", status: "all", priority: "all" };
        this.refresh();
      });
    } else {
      empty.createEl("p", {
        text: "No projects found in your configured vault scope yet.",
      });
      const createBtn = empty.createEl("button", {
        text: "Create first project",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      createBtn.addEventListener("click", () => {
        this.plugin.openNewProjectWizard();
      });
    }
  }
}

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
