import {
  ItemView,
  Modal,
  Notice,
  Setting,
  setIcon,
  type App,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import {
  buildPortfolioProjectMetrics,
  buildPortfolioSummary,
  buildPortfolioTimelineLayout,
  clampPortfolioZoom,
  collectOverdueTasks,
  collectPortfolioFacets,
  collectUpcomingMilestones,
  filterAndSortPortfolioMetrics,
  getNextWorkflowStatuses,
  groupPortfolioMetrics,
  searchPortfolio,
  type PortfolioProjectMetrics,
  type PortfolioTimelineLayout,
} from "../core/PortfolioEngine";
import type ProjectForgePlugin from "../main";
import type {
  MilestoneRecord,
  PortfolioFilter,
  PortfolioGroupBy,
  PortfolioScale,
  ProjectScheduleHealth,
  ProjectSortField,
  ProjectSortOptions,
  SavedPortfolioFilter,
  TaskRecord,
} from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export const PROJECT_PORTFOLIO_VIEW_TYPE = "project-forge-portfolio";
export const PROJECT_PORTFOLIO_ICON = "briefcase";

export type PortfolioTab = "overview" | "timeline" | "comparison" | "alerts";

export interface PortfolioViewState extends Record<string, unknown> {
  tab?: PortfolioTab;
  scale?: PortfolioScale;
}

class SavePortfolioFilterModal extends Modal {
  private readonly onSave: (name: string) => void;
  private filterName = "";

  constructor(app: App, onSave: (name: string) => void) {
    super(app);
    this.onSave = onSave;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: "Save portfolio filter",
      cls: "project-forge-modal-title",
    });
    contentEl.createEl("p", {
      text: "Save your current portfolio search, filters, grouping, and sort order for one-click reuse.",
      cls: "project-forge-hint",
    });

    new Setting(contentEl)
      .setName("Filter name")
      .setDesc("Short descriptive name (e.g. Active Q1, At-Risk Projects).")
      .addText((text) => {
        text.setPlaceholder("Active high-priority").onChange((value) => {
          this.filterName = value;
        });
        text.inputEl.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            this.submit();
          }
        });
      });

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = footer.createEl("button", {
      text: "Save filter",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => this.submit());
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private submit(): void {
    const trimmed = this.filterName.trim();
    if (!trimmed) {
      new Notice("Please enter a name for the saved filter.");
      return;
    }
    this.onSave(trimmed);
    this.close();
  }
}

/**
 * Multi-project Portfolio Management view providing:
 * - Portfolio Dashboard (KPIs, workflow overview, category summary, grouped project cards)
 * - Portfolio Timeline / Gantt (multi-project spans, progress fills, milestone pins, zoom/scale)
 * - Project Progress Comparison (progress vs. schedule elapsed, health indicators)
 * - Portfolio Alerts (upcoming milestones & overdue tasks across all projects)
 * - Portfolio-level search, consistent filtering, grouping, and saved filters
 */
export class PortfolioView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private activeTab: PortfolioTab = "overview";
  private filter: PortfolioFilter = {
    search: "",
    status: "all",
    priority: "all",
    category: "all",
    tag: "",
    owner: "",
    overdueOnly: false,
    atRiskOnly: false,
    upcomingMilestonesOnly: false,
  };
  private groupBy: PortfolioGroupBy = "none";
  private sort: ProjectSortOptions = { field: "name", direction: "asc" };
  private activeSavedFilterId: string | null = null;

  // Timeline / Gantt state
  private scale: PortfolioScale = "month";
  private zoom = 1;
  private showMilestonesOnTimeline = true;
  private timelineScrollEl: HTMLElement | null = null;
  private lastLayout: PortfolioTimelineLayout | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_PORTFOLIO_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Portfolio";
  }

  getIcon(): string {
    return PROJECT_PORTFOLIO_ICON;
  }

  getState(): PortfolioViewState {
    return {
      tab: this.activeTab,
      scale: this.scale,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as PortfolioViewState;
      if (
        s.tab === "overview" ||
        s.tab === "timeline" ||
        s.tab === "comparison" ||
        s.tab === "alerts"
      ) {
        this.activeTab = s.tab;
      }
      if (s.scale === "week" || s.scale === "month" || s.scale === "quarter") {
        this.scale = s.scale;
      }
    }
    await super.setState(state, result);
    this.render();
  }

  setActiveTab(tab: PortfolioTab): void {
    this.activeTab = tab;
    this.render();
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
    this.timelineScrollEl = null;
    this.lastLayout = null;
    this.contentEl.empty();
  }

  refresh(): void {
    this.render();
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.addClass("project-forge-portfolio");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge Portfolio");

    const { settings } = this.plugin;
    const todayIso = formatLocalDateToIso(new Date());
    const allProjects = this.plugin.projectService.getProjects();
    const allTasks = this.plugin.taskService.getAllTasks();
    const allMilestones = this.plugin.milestoneService.getAllMilestones();
    const allDecisions = this.plugin.projectIndexer.getAllDecisions();

    const tasksByProject = new Map<string, TaskRecord[]>();
    for (const task of allTasks) {
      const list = tasksByProject.get(task.projectId) ?? [];
      list.push(task);
      tasksByProject.set(task.projectId, list);
    }

    const milestonesByProject = new Map<string, MilestoneRecord[]>();
    for (const ms of allMilestones) {
      const list = milestonesByProject.get(ms.projectId) ?? [];
      list.push(ms);
      milestonesByProject.set(ms.projectId, list);
    }

    const allMetrics = buildPortfolioProjectMetrics(
      allProjects,
      tasksByProject,
      milestonesByProject,
      settings.statusWorkflow,
      todayIso,
      settings.portfolioUpcomingWindowDays,
    );

    const filteredMetrics = filterAndSortPortfolioMetrics(
      allMetrics,
      this.filter,
      this.sort,
      settings.availablePriorities,
      settings.availableStatuses,
      tasksByProject,
      milestonesByProject,
    );

    const facets = collectPortfolioFacets(allProjects, settings);
    const summary = buildPortfolioSummary(
      filteredMetrics,
      settings.statusWorkflow,
    );
    const upcomingMilestones = collectUpcomingMilestones(
      filteredMetrics,
      milestonesByProject,
      todayIso,
      settings.portfolioUpcomingWindowDays,
      true,
    );
    const overdueTasks = collectOverdueTasks(
      filteredMetrics,
      tasksByProject,
      todayIso,
      settings.availablePriorities,
    );

    this.renderHeader(container, filteredMetrics.length, allProjects.length);
    this.renderSavedFiltersBar(container);
    this.renderFilterBar(container, facets);

    const searchQuery = this.filter.search?.trim() ?? "";
    if (searchQuery.length > 0) {
      const hits = searchPortfolio(
        searchQuery,
        allProjects,
        allTasks,
        allMilestones,
        allDecisions,
      );
      this.renderPortfolioSearchHits(container, hits);
    }

    this.renderTabs(container, upcomingMilestones.length, overdueTasks.length);

    if (allProjects.length === 0) {
      this.renderEmptyVaultState(container);
      return;
    }

    switch (this.activeTab) {
      case "overview":
        this.renderOverviewTab(container, filteredMetrics, summary);
        break;
      case "timeline":
        this.renderTimelineTab(
          container,
          filteredMetrics,
          milestonesByProject,
          todayIso,
        );
        break;
      case "comparison":
        this.renderComparisonTab(container, filteredMetrics);
        break;
      case "alerts":
        this.renderAlertsTab(container, upcomingMilestones, overdueTasks);
        break;
    }
  }

  private renderHeader(
    container: HTMLElement,
    shownCount: number,
    totalCount: number,
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });

    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_PORTFOLIO_ICON);

    const headingWrap = titleGroup.createDiv();
    const titleRow = headingWrap.createDiv({
      cls: "project-forge-portfolio-title-row",
    });
    titleRow.createEl("h2", {
      text: "Portfolio",
      cls: "project-forge-title",
    });
    titleRow.createSpan({
      text:
        shownCount === totalCount
          ? `${totalCount} project${totalCount === 1 ? "" : "s"}`
          : `${shownCount} of ${totalCount} projects`,
      cls: "project-forge-badge",
    });
    headingWrap.createEl("p", {
      text: "Cross-project status overview, portfolio timeline, progress comparison, and risk alerts.",
      cls: "project-forge-subtitle",
    });

    const actions = header.createDiv({ cls: "project-forge-action-row" });

    const newProjBtn = actions.createEl("button", {
      text: "New project",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    newProjBtn.addEventListener("click", () => {
      this.plugin.openNewProjectWizard();
    });

    const saveFilterBtn = actions.createEl("button", {
      text: "Save filter",
      attr: { type: "button" },
    });
    saveFilterBtn.addEventListener("click", () => {
      this.openSaveFilterModal();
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
  }

  private renderSavedFiltersBar(container: HTMLElement): void {
    const saved = this.plugin.settings.savedPortfolioFilters;
    if (saved.length === 0) {
      return;
    }

    const bar = container.createDiv({
      cls: "project-forge-saved-filters",
      attr: { role: "group", "aria-label": "Saved portfolio filters" },
    });
    bar.createSpan({
      text: "Saved views:",
      cls: "project-forge-saved-filters-label",
    });

    for (const preset of saved) {
      const pill = bar.createDiv({
        cls: `project-forge-saved-filter-pill${this.activeSavedFilterId === preset.id ? " is-active" : ""}`,
      });

      const applyBtn = pill.createEl("button", {
        text: preset.name,
        cls: "project-forge-saved-filter-apply",
        attr: { type: "button" },
      });
      applyBtn.addEventListener("click", () => {
        this.applySavedFilter(preset);
      });

      const delBtn = pill.createEl("button", {
        text: "×",
        cls: "project-forge-saved-filter-delete",
        attr: {
          type: "button",
          "aria-label": `Delete saved filter ${preset.name}`,
          title: `Delete "${preset.name}"`,
        },
      });
      delBtn.addEventListener("click", () => {
        void this.deleteSavedFilter(preset.id);
      });
    }
  }

  private renderFilterBar(
    container: HTMLElement,
    facets: ReturnType<typeof collectPortfolioFacets>,
  ): void {
    const bar = container.createDiv({ cls: "project-forge-portfolio-filters" });

    // Row 1: Search + primary dropdowns
    const row1 = bar.createDiv({ cls: "project-forge-portfolio-filter-row" });

    const searchInput = row1.createEl("input", {
      cls: "project-forge-search-input project-forge-portfolio-search",
      attr: {
        type: "search",
        placeholder:
          "Search portfolio (projects, tasks, milestones, decisions)...",
        "aria-label": "Portfolio-level search",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.activeSavedFilterId = null;
      this.render();
      // Preserve search input focus after re-render
      const nextInput = this.contentEl.querySelector<HTMLInputElement>(
        ".project-forge-portfolio-search",
      );
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(
          nextInput.value.length,
          nextInput.value.length,
        );
      }
    });

    this.addSelect(
      row1,
      "Filter by status",
      [
        { value: "all", label: "All statuses" },
        ...facets.statuses.map((s) => ({ value: s, label: s })),
      ],
      this.filter.status ?? "all",
      (value) => {
        this.filter.status = value;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    this.addSelect(
      row1,
      "Filter by category",
      [
        { value: "all", label: "All categories" },
        ...facets.categories.map((c) => ({ value: c, label: c })),
        { value: "__uncategorized__", label: "Uncategorized" },
      ],
      this.filter.category ?? "all",
      (value) => {
        this.filter.category = value;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    this.addSelect(
      row1,
      "Filter by priority",
      [
        { value: "all", label: "All priorities" },
        ...facets.priorities.map((p) => ({ value: p, label: p })),
      ],
      this.filter.priority ?? "all",
      (value) => {
        this.filter.priority = value;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    if (facets.tags.length > 0) {
      this.addSelect(
        row1,
        "Filter by tag",
        [
          { value: "", label: "All tags" },
          ...facets.tags.map((t) => ({ value: t, label: `#${t}` })),
        ],
        this.filter.tag ?? "",
        (value) => {
          this.filter.tag = value;
          this.activeSavedFilterId = null;
          this.render();
        },
      );
    }

    if (facets.owners.length > 0) {
      this.addSelect(
        row1,
        "Filter by owner",
        [
          { value: "", label: "All owners" },
          ...facets.owners.map((o) => ({ value: o, label: o })),
        ],
        this.filter.owner ?? "",
        (value) => {
          this.filter.owner = value;
          this.activeSavedFilterId = null;
          this.render();
        },
      );
    }

    // Row 2: Group by, Sort, Quick flag pills, Clear
    const row2 = bar.createDiv({ cls: "project-forge-portfolio-filter-row" });

    this.addSelect(
      row2,
      "Group projects by",
      [
        { value: "none", label: "Group: None" },
        { value: "status", label: "Group: Status" },
        { value: "category", label: "Group: Category" },
        { value: "priority", label: "Group: Priority" },
        { value: "owner", label: "Group: Owner" },
        { value: "tag", label: "Group: Tag" },
      ],
      this.groupBy,
      (value) => {
        this.groupBy = value as PortfolioGroupBy;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    this.addSelect(
      row2,
      "Sort projects by",
      [
        { value: "name", label: "Sort: Name" },
        { value: "status", label: "Sort: Status" },
        { value: "category", label: "Sort: Category" },
        { value: "priority", label: "Sort: Priority" },
        { value: "progress", label: "Sort: Progress" },
        { value: "startDate", label: "Sort: Start date" },
        { value: "endDate", label: "Sort: End date" },
        { value: "updated", label: "Sort: Last updated" },
      ],
      this.sort.field,
      (value) => {
        this.sort = { ...this.sort, field: value as ProjectSortField };
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    const dirBtn = row2.createEl("button", {
      text: this.sort.direction === "asc" ? "↑ Asc" : "↓ Desc",
      cls: "project-forge-compact-btn",
      attr: { type: "button", "aria-label": "Toggle sort direction" },
    });
    dirBtn.addEventListener("click", () => {
      this.sort = {
        ...this.sort,
        direction: this.sort.direction === "asc" ? "desc" : "asc",
      };
      this.activeSavedFilterId = null;
      this.render();
    });

    this.addTogglePill(
      row2,
      "At-risk only",
      this.filter.atRiskOnly === true,
      () => {
        this.filter.atRiskOnly = !this.filter.atRiskOnly;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    this.addTogglePill(
      row2,
      "Has overdue tasks",
      this.filter.overdueOnly === true,
      () => {
        this.filter.overdueOnly = !this.filter.overdueOnly;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    this.addTogglePill(
      row2,
      "Upcoming milestones",
      this.filter.upcomingMilestonesOnly === true,
      () => {
        this.filter.upcomingMilestonesOnly =
          !this.filter.upcomingMilestonesOnly;
        this.activeSavedFilterId = null;
        this.render();
      },
    );

    if (this.hasActiveFilters()) {
      const clearBtn = row2.createEl("button", {
        text: "Clear filters",
        cls: "project-forge-compact-btn",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        this.resetFilters();
      });
    }
  }

  private renderPortfolioSearchHits(
    container: HTMLElement,
    hits: ReturnType<typeof searchPortfolio>,
  ): void {
    const crossHits =
      hits.tasks.length + hits.milestones.length + hits.decisions.length;
    if (crossHits === 0) {
      return;
    }

    const card = container.createDiv({
      cls: "project-forge-card project-forge-portfolio-search-hits",
    });
    card.createEl("div", {
      text: `Portfolio search matches for "${hits.query}": ${hits.projects.length} project(s), ${hits.tasks.length} task(s), ${hits.milestones.length} milestone(s), ${hits.decisions.length} decision(s)`,
      cls: "project-forge-portfolio-search-summary",
    });

    const list = card.createDiv({ cls: "project-forge-portfolio-hit-list" });

    for (const entry of hits.tasks.slice(0, 6)) {
      const btn = list.createEl("button", {
        cls: "project-forge-portfolio-hit-chip",
        attr: { type: "button" },
      });
      btn.createSpan({ text: "Task", cls: "project-forge-badge" });
      btn.createSpan({
        text: `${entry.task.title} · ${entry.projectName}`,
      });
      btn.addEventListener("click", () => {
        this.plugin.openEditTaskModal(entry.task);
      });
    }

    for (const entry of hits.milestones.slice(0, 6)) {
      const btn = list.createEl("button", {
        cls: "project-forge-portfolio-hit-chip",
        attr: { type: "button" },
      });
      btn.createSpan({ text: "Milestone", cls: "project-forge-badge" });
      btn.createSpan({
        text: `${entry.milestone.title} · ${entry.projectName}`,
      });
      btn.addEventListener("click", () => {
        this.plugin.openEditMilestoneModal(entry.milestone);
      });
    }

    for (const entry of hits.decisions.slice(0, 6)) {
      const btn = list.createEl("button", {
        cls: "project-forge-portfolio-hit-chip",
        attr: { type: "button" },
      });
      btn.createSpan({ text: "Decision", cls: "project-forge-badge" });
      btn.createSpan({
        text: `${entry.decision.title} · ${entry.projectName}`,
      });
      btn.addEventListener("click", () => {
        this.plugin.openEditDecisionModal(entry.decision);
      });
    }
  }

  private renderTabs(
    container: HTMLElement,
    upcomingCount: number,
    overdueCount: number,
  ): void {
    const tabBar = container.createDiv({
      cls: "project-forge-tabs",
      attr: { role: "tablist", "aria-label": "Portfolio sections" },
    });

    const tabs: Array<{ id: PortfolioTab; label: string }> = [
      { id: "overview", label: "Overview" },
      { id: "timeline", label: "Portfolio Timeline" },
      { id: "comparison", label: "Progress Comparison" },
      {
        id: "alerts",
        label: `Milestones & Overdue (${upcomingCount + overdueCount})`,
      },
    ];

    for (const tab of tabs) {
      const btn = tabBar.createEl("button", {
        text: tab.label,
        cls: `project-forge-tab${this.activeTab === tab.id ? " is-active" : ""}`,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": this.activeTab === tab.id ? "true" : "false",
        },
      });
      btn.addEventListener("click", () => {
        this.activeTab = tab.id;
        this.render();
      });
    }
  }

  private renderOverviewTab(
    container: HTMLElement,
    metrics: readonly PortfolioProjectMetrics[],
    summary: ReturnType<typeof buildPortfolioSummary>,
  ): void {
    // KPI strip
    const kpiCard = container.createDiv({ cls: "project-forge-card" });
    const stats = kpiCard.createDiv({ cls: "project-forge-stat-row" });
    this.addStat(stats, "Projects", String(summary.totalProjects));
    this.addStat(stats, "Active", String(summary.byPhase.active));
    this.addStat(
      stats,
      "Avg progress",
      summary.averageProgress !== null ? `${summary.averageProgress}%` : "—",
    );
    this.addStat(
      stats,
      "At risk",
      String(summary.atRiskProjects),
      summary.atRiskProjects > 0 ? "is-warning" : "",
    );
    this.addStat(
      stats,
      "Overdue tasks",
      String(summary.overdueTasks),
      summary.overdueTasks > 0 ? "is-danger" : "",
    );
    this.addStat(
      stats,
      `Upcoming (${this.plugin.settings.portfolioUpcomingWindowDays}d)`,
      String(summary.upcomingMilestones),
    );

    // Status Workflow Overview
    if (summary.statusBreakdown.length > 0) {
      const statusCard = container.createDiv({ cls: "project-forge-card" });
      statusCard.createEl("h3", {
        text: "Status workflow overview",
        cls: "project-forge-section-title",
      });

      if (summary.totalProjects > 0) {
        const bar = statusCard.createDiv({
          cls: "project-forge-portfolio-status-bar",
        });
        for (const item of summary.statusBreakdown) {
          if (item.count === 0) continue;
          const seg = bar.createDiv({
            cls: `project-forge-portfolio-status-seg is-phase-${item.phase}`,
            attr: {
              title: `${item.status}: ${item.count} (${item.percentage}%)`,
            },
          });
          seg.style.width = `${Math.max(4, item.percentage)}%`;
        }
      }

      const chips = statusCard.createDiv({
        cls: "project-forge-portfolio-breakdown-grid",
      });
      for (const item of summary.statusBreakdown) {
        const isSelected =
          (this.filter.status ?? "all").toLowerCase() ===
          item.status.toLowerCase();
        const chip = chips.createEl("button", {
          cls: `project-forge-portfolio-breakdown-card is-phase-${item.phase}${isSelected ? " is-active" : ""}`,
          attr: { type: "button" },
        });
        chip.createDiv({
          text: String(item.count),
          cls: "project-forge-stat-value",
        });
        chip.createDiv({
          text: item.status,
          cls: "project-forge-stat-label",
        });
        chip.createDiv({
          text: `${item.percentage}% · ${item.phase}`,
          cls: "project-forge-hint",
        });
        chip.addEventListener("click", () => {
          this.filter.status = isSelected ? "all" : item.status;
          this.activeSavedFilterId = null;
          this.render();
        });
      }
    }

    // Category distribution strip (if any project has a category)
    const hasCategories = summary.categoryBreakdown.some(
      (c) => c.category !== "Uncategorized",
    );
    if (hasCategories) {
      const catCard = container.createDiv({ cls: "project-forge-card" });
      catCard.createEl("h3", {
        text: "Categories",
        cls: "project-forge-section-title",
      });
      const catRow = catCard.createDiv({
        cls: "project-forge-portfolio-cat-row",
      });
      for (const cat of summary.categoryBreakdown) {
        const filterVal =
          cat.category === "Uncategorized" ? "__uncategorized__" : cat.category;
        const isSelected = this.filter.category === filterVal;
        const pill = catRow.createEl("button", {
          cls: `project-forge-portfolio-cat-pill${isSelected ? " is-active" : ""}`,
          attr: { type: "button" },
        });
        pill.createSpan({ text: cat.category, cls: "project-forge-cat-name" });
        pill.createSpan({
          text: `${cat.count} · ${cat.averageProgress !== null ? `${cat.averageProgress}%` : "—"}`,
          cls: "project-forge-badge",
        });
        pill.addEventListener("click", () => {
          this.filter.category = isSelected ? "all" : filterVal;
          this.activeSavedFilterId = null;
          this.render();
        });
      }
    }

    // Grouped project cards
    if (metrics.length === 0) {
      const empty = container.createDiv({ cls: "project-forge-empty-state" });
      empty.createEl("p", {
        text: "No projects match the active portfolio filters.",
      });
      return;
    }

    const groups = groupPortfolioMetrics(
      metrics,
      this.groupBy,
      this.plugin.settings.availableStatuses,
      this.plugin.settings.availablePriorities,
    );

    for (const group of groups) {
      const section = container.createDiv({
        cls: "project-forge-portfolio-group",
      });
      if (this.groupBy !== "none") {
        const groupHeader = section.createDiv({
          cls: "project-forge-portfolio-group-header",
        });
        const left = groupHeader.createDiv({
          cls: "project-forge-portfolio-group-title",
        });
        left.createEl("h3", { text: group.label });
        left.createSpan({
          text: `${group.items.length} project${group.items.length === 1 ? "" : "s"}`,
          cls: "project-forge-badge",
        });

        const right = groupHeader.createDiv({
          cls: "project-forge-portfolio-group-meta",
        });
        if (group.averageProgress !== null) {
          right.createSpan({ text: `Avg ${group.averageProgress}%` });
        }
        if (group.overdueTasks > 0) {
          right.createSpan({
            text: `${group.overdueTasks} overdue`,
            cls: "project-forge-text-danger",
          });
        }
        if (group.atRiskCount > 0) {
          right.createSpan({
            text: `${group.atRiskCount} at risk`,
            cls: "project-forge-text-warning",
          });
        }
      }

      const grid = section.createDiv({ cls: "project-forge-portfolio-grid" });
      for (const item of group.items) {
        this.renderProjectPortfolioCard(grid, item);
      }
    }
  }

  private renderProjectPortfolioCard(
    parent: HTMLElement,
    item: PortfolioProjectMetrics,
  ): void {
    const { project, progressSummary } = item;
    const card = parent.createDiv({
      cls: `project-forge-card project-forge-portfolio-card is-health-${item.health}`,
    });

    const top = card.createDiv({ cls: "project-forge-portfolio-card-top" });
    const titleBtn = top.createEl("button", {
      text: project.name,
      cls: "project-forge-portfolio-card-title",
      attr: { type: "button" },
    });
    titleBtn.addEventListener("click", () => {
      void this.plugin.openProjectDashboard(project.id);
    });

    top.createSpan({
      text: formatHealthLabel(item.health),
      cls: `project-forge-badge project-forge-health-badge is-health-${item.health}`,
    });

    const badges = card.createDiv({
      cls: "project-forge-portfolio-card-badges",
    });
    badges.createSpan({
      text: project.status,
      cls: "project-forge-badge",
    });
    badges.createSpan({
      text: project.priority,
      cls: "project-forge-badge",
    });
    if (project.category) {
      badges.createSpan({
        text: project.category,
        cls: "project-forge-badge project-forge-category-badge",
      });
    }
    if (project.owner) {
      badges.createSpan({
        text: project.owner,
        cls: "project-forge-hint",
      });
    }

    if (project.description) {
      card.createEl("p", {
        text: project.description,
        cls: "project-forge-portfolio-card-desc",
      });
    }

    // Progress bar
    const progWrap = card.createDiv({ cls: "project-forge-progress-block" });
    const progHeader = progWrap.createDiv({
      cls: "project-forge-progress-label-row",
    });
    progHeader.createSpan({
      text:
        item.effectiveProgress !== null
          ? `Progress: ${item.effectiveProgress}% (${progressSummary.mode})`
          : "Progress: —",
    });
    if (item.startDate || item.endDate) {
      progHeader.createSpan({
        text: `${item.startDate ?? "?"} → ${item.endDate ?? "?"}`,
        cls: "project-forge-hint",
      });
    }

    const track = progWrap.createDiv({ cls: "project-forge-progress-track" });
    const fill = track.createDiv({ cls: "project-forge-progress-fill" });
    fill.style.width = `${item.effectiveProgress ?? 0}%`;

    // Metrics footer
    const metricsRow = card.createDiv({
      cls: "project-forge-portfolio-card-metrics",
    });
    metricsRow.createSpan({
      text: `Tasks: ${progressSummary.completedTasks}/${progressSummary.activeTasks}`,
    });
    metricsRow.createSpan({
      text: `Milestones: ${progressSummary.achievedMilestones}/${progressSummary.totalMilestones}`,
    });
    if (progressSummary.overdueTasks > 0) {
      metricsRow.createSpan({
        text: `${progressSummary.overdueTasks} overdue`,
        cls: "project-forge-text-danger",
      });
    }

    if (project.tags.length > 0) {
      const tagsRow = card.createDiv({ cls: "project-forge-tag-list" });
      for (const tag of project.tags.slice(0, 5)) {
        tagsRow.createSpan({
          text: `#${tag}`,
          cls: "project-forge-tag-chip",
        });
      }
    }

    // Workflow quick transitions
    const nextStatuses = getNextWorkflowStatuses(
      project.status,
      this.plugin.settings.statusWorkflow,
    );
    const actionsRow = card.createDiv({
      cls: "project-forge-portfolio-card-actions",
    });

    const dashBtn = actionsRow.createEl("button", {
      text: "Dashboard",
      cls: "project-forge-compact-btn",
      attr: { type: "button" },
    });
    dashBtn.addEventListener("click", () => {
      void this.plugin.openProjectDashboard(project.id);
    });

    const ganttBtn = actionsRow.createEl("button", {
      text: "Gantt",
      cls: "project-forge-compact-btn",
      attr: { type: "button" },
    });
    ganttBtn.addEventListener("click", () => {
      void this.plugin.openGanttView(project.id);
    });

    const knowledgeBtn = actionsRow.createEl("button", {
      text: "Knowledge",
      cls: "project-forge-compact-btn",
      attr: { type: "button" },
    });
    knowledgeBtn.addEventListener("click", () => {
      void this.plugin.openKnowledgeView(project.id);
    });

    const noteBtn = actionsRow.createEl("button", {
      text: "Note",
      cls: "project-forge-compact-btn",
      attr: { type: "button" },
    });
    noteBtn.addEventListener("click", () => {
      void this.plugin.projectService.openProjectNote(project.filePath);
    });

    for (const nextStatus of nextStatuses.slice(0, 2)) {
      const advanceBtn = actionsRow.createEl("button", {
        text: `→ ${nextStatus}`,
        cls: "project-forge-compact-btn project-forge-workflow-btn",
        attr: {
          type: "button",
          title: `Advance workflow status to "${nextStatus}"`,
        },
      });
      advanceBtn.addEventListener("click", () => {
        void this.advanceProjectStatus(project.id, project.name, nextStatus);
      });
    }
  }

  private renderTimelineTab(
    container: HTMLElement,
    metrics: readonly PortfolioProjectMetrics[],
    milestonesByProject: ReadonlyMap<string, readonly MilestoneRecord[]>,
    todayIso: string,
  ): void {
    const layout = buildPortfolioTimelineLayout(metrics, milestonesByProject, {
      scale: this.scale,
      zoom: this.zoom,
      groupBy: this.groupBy,
      todayIso,
      statusOrder: this.plugin.settings.availableStatuses,
      priorityOrder: this.plugin.settings.availablePriorities,
    });
    this.lastLayout = layout;

    // Toolbar
    const toolbar = container.createDiv({
      cls: "project-forge-portfolio-timeline-toolbar",
    });

    const scaleGroup = toolbar.createDiv({ cls: "project-forge-segmented" });
    for (const scale of ["week", "month", "quarter"] as const) {
      const btn = scaleGroup.createEl("button", {
        text: scale.charAt(0).toUpperCase() + scale.slice(1),
        cls: `project-forge-segmented-btn${this.scale === scale ? " is-active" : ""}`,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.scale = scale;
        this.render();
      });
    }

    const zoomGroup = toolbar.createDiv({ cls: "project-forge-action-row" });
    const zoomOut = zoomGroup.createEl("button", {
      text: "−",
      cls: "project-forge-compact-btn",
      attr: { type: "button", "aria-label": "Zoom out" },
    });
    zoomOut.addEventListener("click", () => {
      this.zoom = clampPortfolioZoom(this.zoom - 0.25);
      this.render();
    });
    zoomGroup.createSpan({
      text: `${Math.round(this.zoom * 100)}%`,
      cls: "project-forge-hint",
    });
    const zoomIn = zoomGroup.createEl("button", {
      text: "+",
      cls: "project-forge-compact-btn",
      attr: { type: "button", "aria-label": "Zoom in" },
    });
    zoomIn.addEventListener("click", () => {
      this.zoom = clampPortfolioZoom(this.zoom + 0.25);
      this.render();
    });

    const todayBtn = zoomGroup.createEl("button", {
      text: "Today",
      cls: "project-forge-compact-btn",
      attr: { type: "button" },
    });
    todayBtn.addEventListener("click", () => {
      this.scrollTimelineToToday();
    });

    this.addTogglePill(
      toolbar,
      "Show milestones",
      this.showMilestonesOnTimeline,
      () => {
        this.showMilestonesOnTimeline = !this.showMilestonesOnTimeline;
        this.render();
      },
    );

    // Main Gantt split shell
    const shell = container.createDiv({
      cls: "project-forge-portfolio-gantt-shell",
    });

    // Left sticky labels column
    const labelsCol = shell.createDiv({
      cls: "project-forge-portfolio-gantt-labels",
    });
    labelsCol.createDiv({
      text: "Project",
      cls: "project-forge-portfolio-gantt-labels-header",
    });
    const labelsBody = labelsCol.createDiv({
      cls: "project-forge-portfolio-gantt-labels-body",
    });
    labelsBody.style.height = `${layout.totalHeight}px`;

    for (const row of layout.rows) {
      if (row.kind === "group") {
        const el = labelsBody.createDiv({
          cls: "project-forge-portfolio-gantt-group-label",
        });
        el.style.top = `${row.y}px`;
        el.style.height = `${row.height}px`;
        el.createSpan({ text: row.label });
        el.createSpan({ text: String(row.count), cls: "project-forge-badge" });
      } else {
        const el = labelsBody.createDiv({
          cls: "project-forge-portfolio-gantt-project-label",
        });
        el.style.top = `${row.y}px`;
        el.style.height = `${row.height}px`;

        const btn = el.createEl("button", {
          text: row.metrics.project.name,
          cls: "project-forge-portfolio-gantt-name-btn",
          attr: {
            type: "button",
            title: `${row.metrics.project.name} (${row.startDate} → ${row.endDate})`,
          },
        });
        btn.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(row.metrics.project.id);
        });

        const meta = el.createDiv({
          cls: "project-forge-portfolio-gantt-submeta",
        });
        meta.createSpan({ text: row.metrics.project.status });
        if (row.metrics.effectiveProgress !== null) {
          meta.createSpan({ text: `· ${row.metrics.effectiveProgress}%` });
        }
        if (row.metrics.dateSource === "inferred") {
          meta.createSpan({ text: "· inferred" });
        }
      }
    }

    // Right scrollable timeline
    const scrollEl = shell.createDiv({
      cls: "project-forge-portfolio-gantt-scroll",
    });
    this.timelineScrollEl = scrollEl;

    const canvas = scrollEl.createDiv({
      cls: "project-forge-portfolio-gantt-canvas",
    });
    canvas.style.width = `${layout.totalWidth}px`;

    // Header ticks
    const headerRow = canvas.createDiv({
      cls: "project-forge-portfolio-gantt-ticks",
    });
    for (const tick of layout.ticks) {
      const tickEl = headerRow.createDiv({
        cls: "project-forge-portfolio-gantt-tick",
      });
      tickEl.style.left = `${tick.x}px`;
      tickEl.style.width = `${tick.width}px`;
      tickEl.createDiv({ text: tick.label, cls: "project-forge-tick-main" });
      if (tick.subLabel) {
        tickEl.createDiv({
          text: tick.subLabel,
          cls: "project-forge-tick-sub",
        });
      }
    }

    // Body lanes
    const bodyEl = canvas.createDiv({
      cls: "project-forge-portfolio-gantt-body",
    });
    bodyEl.style.height = `${layout.totalHeight}px`;

    // Vertical grid lines
    for (const tick of layout.ticks) {
      const line = bodyEl.createDiv({
        cls: "project-forge-portfolio-gantt-gridline",
      });
      line.style.left = `${tick.x}px`;
    }

    // Today marker
    if (layout.todayX !== null) {
      const todayLine = bodyEl.createDiv({
        cls: "project-forge-portfolio-today-line",
        attr: { title: `Today (${layout.todayIso})` },
      });
      todayLine.style.left = `${layout.todayX}px`;
    }

    // Rows
    for (const row of layout.rows) {
      if (row.kind === "group") {
        const band = bodyEl.createDiv({
          cls: "project-forge-portfolio-gantt-group-band",
        });
        band.style.top = `${row.y}px`;
        band.style.height = `${row.height}px`;
      } else {
        const lane = bodyEl.createDiv({
          cls: "project-forge-portfolio-gantt-lane",
        });
        lane.style.top = `${row.y}px`;
        lane.style.height = `${row.height}px`;

        const bar = lane.createEl("button", {
          cls: `project-forge-portfolio-bar is-health-${row.metrics.health}${row.metrics.dateSource === "inferred" ? " is-inferred" : ""}`,
          attr: {
            type: "button",
            title: `${row.metrics.project.name}\n${row.startDate} → ${row.endDate} (${row.durationDays}d)\nProgress: ${row.metrics.effectiveProgress ?? 0}% · Health: ${formatHealthLabel(row.metrics.health)}`,
          },
        });
        bar.style.left = `${row.x}px`;
        bar.style.width = `${row.width}px`;

        const fill = bar.createDiv({ cls: "project-forge-portfolio-bar-fill" });
        fill.style.width = `${row.metrics.effectiveProgress ?? 0}%`;

        bar.createSpan({
          text:
            row.width > 90
              ? `${row.metrics.project.name}${row.metrics.effectiveProgress !== null ? ` (${row.metrics.effectiveProgress}%)` : ""}`
              : "",
          cls: "project-forge-portfolio-bar-label",
        });

        bar.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(row.metrics.project.id);
        });

        if (this.showMilestonesOnTimeline) {
          for (const pin of row.milestonePins) {
            const diamond = lane.createEl("button", {
              cls: `project-forge-portfolio-milestone-pin is-status-${pin.milestone.status}${pin.isPastDue ? " is-past-due" : ""}`,
              attr: {
                type: "button",
                "aria-label": `Milestone: ${pin.milestone.title} (${pin.date})`,
                title: `Milestone: ${pin.milestone.title}\nDate: ${pin.date} · Status: ${pin.milestone.status}`,
              },
            });
            diamond.style.left = `${pin.x}px`;
            diamond.addEventListener("click", (event) => {
              event.stopPropagation();
              this.plugin.openEditMilestoneModal(pin.milestone);
            });
          }
        }
      }
    }

    // Unscheduled projects drawer
    if (layout.unscheduledProjects.length > 0) {
      const drawer = container.createDiv({ cls: "project-forge-card" });
      drawer.createEl("h3", {
        text: `Unscheduled projects (${layout.unscheduledProjects.length})`,
        cls: "project-forge-section-title",
      });
      const list = drawer.createDiv({
        cls: "project-forge-portfolio-unscheduled",
      });
      for (const item of layout.unscheduledProjects) {
        const chip = list.createDiv({
          cls: "project-forge-portfolio-unscheduled-item",
        });
        chip.createSpan({ text: item.project.name });
        const editBtn = chip.createEl("button", {
          text: "Set dates",
          cls: "project-forge-compact-btn",
          attr: { type: "button" },
        });
        editBtn.addEventListener("click", () => {
          this.plugin.openEditProjectModal(item.project);
        });
      }
    }
  }

  private renderComparisonTab(
    container: HTMLElement,
    metrics: readonly PortfolioProjectMetrics[],
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Project progress & schedule comparison",
      cls: "project-forge-section-title",
    });

    if (metrics.length === 0) {
      card.createEl("p", {
        text: "No projects match the active portfolio filters.",
        cls: "project-forge-hint",
      });
      return;
    }

    const wrap = card.createDiv({ cls: "project-forge-table-wrap" });
    const table = wrap.createEl("table", {
      cls: "project-forge-comparison-table",
    });
    const thead = table.createEl("thead");
    const headerRow = thead.createEl("tr");
    for (const heading of [
      "Project",
      "Category",
      "Status",
      "Health",
      "Progress",
      "Schedule elapsed",
      "Tasks",
      "Milestones",
      "Overdue",
      "Actions",
    ]) {
      headerRow.createEl("th", { text: heading });
    }

    const tbody = table.createEl("tbody");
    for (const item of metrics) {
      const { project, progressSummary } = item;
      const tr = tbody.createEl("tr");

      // Project name
      const nameTd = tr.createEl("td");
      const nameBtn = nameTd.createEl("button", {
        text: project.name,
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      nameBtn.addEventListener("click", () => {
        void this.plugin.openProjectDashboard(project.id);
      });

      tr.createEl("td", { text: project.category || "—" });
      tr.createEl("td", { text: project.status });

      const healthTd = tr.createEl("td");
      healthTd.createSpan({
        text: formatHealthLabel(item.health),
        cls: `project-forge-badge project-forge-health-badge is-health-${item.health}`,
      });

      // Effective progress bar cell
      const progTd = tr.createEl("td");
      const progCell = progTd.createDiv({ cls: "project-forge-mini-bar-cell" });
      const progTrack = progCell.createDiv({
        cls: "project-forge-progress-track",
      });
      const progFill = progTrack.createDiv({
        cls: "project-forge-progress-fill",
      });
      progFill.style.width = `${item.effectiveProgress ?? 0}%`;
      progCell.createSpan({
        text:
          item.effectiveProgress !== null ? `${item.effectiveProgress}%` : "—",
        cls: "project-forge-mini-bar-val",
      });

      // Schedule elapsed bar cell
      const schedTd = tr.createEl("td");
      if (item.scheduleElapsedPercent !== null) {
        const schedCell = schedTd.createDiv({
          cls: "project-forge-mini-bar-cell",
        });
        const schedTrack = schedCell.createDiv({
          cls: "project-forge-progress-track",
        });
        const schedFill = schedTrack.createDiv({
          cls: "project-forge-progress-fill is-schedule",
        });
        schedFill.style.width = `${item.scheduleElapsedPercent}%`;
        schedCell.createSpan({
          text: `${item.scheduleElapsedPercent}%`,
          cls: "project-forge-mini-bar-val",
        });
      } else {
        schedTd.setText("—");
      }

      tr.createEl("td", {
        text: `${progressSummary.completedTasks}/${progressSummary.activeTasks}`,
      });
      tr.createEl("td", {
        text: `${progressSummary.achievedMilestones}/${progressSummary.totalMilestones}`,
      });

      const overdueTd = tr.createEl("td", {
        text: String(progressSummary.overdueTasks),
      });
      if (progressSummary.overdueTasks > 0) {
        overdueTd.addClass("project-forge-text-danger");
      }

      const actionsTd = tr.createEl("td");
      const ganttBtn = actionsTd.createEl("button", {
        text: "Gantt",
        cls: "project-forge-compact-btn",
        attr: { type: "button" },
      });
      ganttBtn.addEventListener("click", () => {
        void this.plugin.openGanttView(project.id);
      });
    }
  }

  private renderAlertsTab(
    container: HTMLElement,
    upcomingMilestones: ReturnType<typeof collectUpcomingMilestones>,
    overdueTasks: ReturnType<typeof collectOverdueTasks>,
  ): void {
    // Horizon switcher
    const bar = container.createDiv({
      cls: "project-forge-portfolio-alerts-bar",
    });
    bar.createSpan({
      text: "Upcoming milestones horizon:",
      cls: "project-forge-hint",
    });
    for (const days of [7, 14, 30, 60, 90]) {
      const btn = bar.createEl("button", {
        text: `${days}d`,
        cls: `project-forge-compact-btn${this.plugin.settings.portfolioUpcomingWindowDays === days ? " mod-cta" : ""}`,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.plugin.settings.portfolioUpcomingWindowDays = days;
        void this.plugin.saveSettings();
      });
    }

    const columns = container.createDiv({
      cls: "project-forge-portfolio-alerts-grid",
    });

    // Left: Upcoming & past-due milestones
    const msCard = columns.createDiv({ cls: "project-forge-card" });
    msCard.createEl("h3", {
      text: `Upcoming & past-due milestones (${upcomingMilestones.length})`,
      cls: "project-forge-section-title",
    });

    if (upcomingMilestones.length === 0) {
      msCard.createEl("p", {
        text: `No unachieved milestones due within the next ${this.plugin.settings.portfolioUpcomingWindowDays} days.`,
        cls: "project-forge-hint",
      });
    } else {
      const list = msCard.createDiv({ cls: "project-forge-alert-list" });
      for (const item of upcomingMilestones) {
        const row = list.createDiv({
          cls: `project-forge-alert-row${item.isPastDue ? " is-danger" : ""}`,
        });
        const main = row.createDiv({ cls: "project-forge-alert-main" });
        main.createEl("div", {
          text: item.milestone.title,
          cls: "project-forge-alert-title",
        });
        const meta = main.createDiv({ cls: "project-forge-alert-meta" });
        const projBtn = meta.createEl("button", {
          text: item.projectName,
          cls: "project-forge-link-btn",
          attr: { type: "button" },
        });
        projBtn.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(item.projectId);
        });
        meta.createSpan({ text: `· ${item.plannedDate}` });
        meta.createSpan({
          text: item.isPastDue
            ? `${Math.abs(item.daysUntil)}d past due`
            : item.daysUntil === 0
              ? "Due today"
              : `In ${item.daysUntil}d`,
          cls: `project-forge-badge${item.isPastDue ? " is-danger" : ""}`,
        });

        const editBtn = row.createEl("button", {
          text: "Edit",
          cls: "project-forge-compact-btn",
          attr: { type: "button" },
        });
        editBtn.addEventListener("click", () => {
          this.plugin.openEditMilestoneModal(item.milestone);
        });
      }
    }

    // Right: Overdue tasks
    const taskCard = columns.createDiv({ cls: "project-forge-card" });
    taskCard.createEl("h3", {
      text: `Overdue tasks (${overdueTasks.length})`,
      cls: "project-forge-section-title",
    });

    if (overdueTasks.length === 0) {
      taskCard.createEl("p", {
        text: "No overdue tasks across the filtered portfolio.",
        cls: "project-forge-hint",
      });
    } else {
      const list = taskCard.createDiv({ cls: "project-forge-alert-list" });
      for (const item of overdueTasks) {
        const row = list.createDiv({
          cls: "project-forge-alert-row is-danger",
        });

        const checkbox = row.createEl("input", {
          attr: {
            type: "checkbox",
            "aria-label": `Complete task ${item.task.title}`,
          },
        });
        checkbox.checked = false;
        checkbox.addEventListener("change", () => {
          void this.plugin.taskService
            .toggleTaskCompletion(item.projectId, item.task.id)
            .catch((err) => {
              new Notice(
                err instanceof Error ? err.message : "Could not update task.",
              );
            });
        });

        const main = row.createDiv({ cls: "project-forge-alert-main" });
        main.createEl("div", {
          text: item.task.title,
          cls: "project-forge-alert-title",
        });
        const meta = main.createDiv({ cls: "project-forge-alert-meta" });
        const projBtn = meta.createEl("button", {
          text: item.projectName,
          cls: "project-forge-link-btn",
          attr: { type: "button" },
        });
        projBtn.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(item.projectId);
        });
        meta.createSpan({ text: `· Due ${item.dueDate}` });
        meta.createSpan({
          text: `${item.daysOverdue}d overdue`,
          cls: "project-forge-badge is-danger",
        });
        meta.createSpan({
          text: item.task.priority,
          cls: "project-forge-badge",
        });

        const editBtn = row.createEl("button", {
          text: "Edit",
          cls: "project-forge-compact-btn",
          attr: { type: "button" },
        });
        editBtn.addEventListener("click", () => {
          this.plugin.openEditTaskModal(item.task);
        });
      }
    }
  }

  private renderEmptyVaultState(container: HTMLElement): void {
    const empty = container.createDiv({ cls: "project-forge-empty-state" });
    empty.createEl("h3", { text: "No projects indexed yet" });
    empty.createEl("p", {
      text: "Create a project with the New Project Wizard or add `type: project` frontmatter to existing Markdown notes.",
    });
    const btn = empty.createEl("button", {
      text: "Create first project",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    btn.addEventListener("click", () => {
      this.plugin.openNewProjectWizard();
    });
  }

  private openSaveFilterModal(): void {
    new SavePortfolioFilterModal(this.app, (name) => {
      const id = `pf-filter-${Date.now().toString(36)}`;
      const saved: SavedPortfolioFilter = {
        id,
        name,
        filter: { ...this.filter },
        groupBy: this.groupBy,
        sort: { ...this.sort },
      };
      this.plugin.settings.savedPortfolioFilters = [
        ...this.plugin.settings.savedPortfolioFilters,
        saved,
      ];
      this.activeSavedFilterId = id;
      void this.plugin.saveSettings().then(() => {
        new Notice(`Saved portfolio filter "${name}".`);
      });
    }).open();
  }

  private applySavedFilter(preset: SavedPortfolioFilter): void {
    this.filter = { ...preset.filter };
    this.groupBy = preset.groupBy;
    this.sort = { ...preset.sort };
    this.activeSavedFilterId = preset.id;
    this.render();
  }

  private async deleteSavedFilter(id: string): Promise<void> {
    this.plugin.settings.savedPortfolioFilters =
      this.plugin.settings.savedPortfolioFilters.filter((f) => f.id !== id);
    if (this.activeSavedFilterId === id) {
      this.activeSavedFilterId = null;
    }
    await this.plugin.saveSettings();
    new Notice("Removed saved portfolio filter.");
  }

  private async advanceProjectStatus(
    projectId: string,
    projectName: string,
    nextStatus: string,
  ): Promise<void> {
    try {
      await this.plugin.projectService.updateProject(projectId, {
        status: nextStatus,
      });
      new Notice(`Moved "${projectName}" to "${nextStatus}".`);
    } catch (error) {
      new Notice(
        error instanceof Error
          ? error.message
          : "Unable to update project status.",
      );
    }
  }

  private scrollTimelineToToday(): void {
    if (
      !this.timelineScrollEl ||
      !this.lastLayout ||
      this.lastLayout.todayX === null
    ) {
      return;
    }
    const targetLeft = Math.max(
      0,
      this.lastLayout.todayX - this.timelineScrollEl.clientWidth / 3,
    );
    this.timelineScrollEl.scrollLeft = targetLeft;
  }

  private hasActiveFilters(): boolean {
    return Boolean(
      (this.filter.search && this.filter.search.trim().length > 0) ||
      (this.filter.status && this.filter.status !== "all") ||
      (this.filter.priority && this.filter.priority !== "all") ||
      (this.filter.category && this.filter.category !== "all") ||
      (this.filter.tag && this.filter.tag.trim().length > 0) ||
      (this.filter.owner && this.filter.owner.trim().length > 0) ||
      this.filter.overdueOnly ||
      this.filter.atRiskOnly ||
      this.filter.upcomingMilestonesOnly,
    );
  }

  private resetFilters(): void {
    this.filter = {
      search: "",
      status: "all",
      priority: "all",
      category: "all",
      tag: "",
      owner: "",
      overdueOnly: false,
      atRiskOnly: false,
      upcomingMilestonesOnly: false,
    };
    this.activeSavedFilterId = null;
    this.render();
  }

  private addSelect(
    parent: HTMLElement,
    ariaLabel: string,
    options: Array<{ value: string; label: string }>,
    currentValue: string,
    onChange: (value: string) => void,
  ): void {
    const select = parent.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": ariaLabel },
    });
    for (const opt of options) {
      select.createEl("option", { value: opt.value, text: opt.label });
    }
    select.value = currentValue;
    select.addEventListener("change", () => {
      onChange(select.value);
    });
  }

  private addTogglePill(
    parent: HTMLElement,
    label: string,
    active: boolean,
    onClick: () => void,
  ): void {
    const btn = parent.createEl("button", {
      text: label,
      cls: `project-forge-toggle-pill${active ? " is-active" : ""}`,
      attr: {
        type: "button",
        "aria-pressed": active ? "true" : "false",
      },
    });
    btn.addEventListener("click", onClick);
  }

  private addStat(
    parent: HTMLElement,
    label: string,
    value: string,
    extraClass = "",
  ): void {
    const item = parent.createDiv({
      cls: `project-forge-stat${extraClass ? ` ${extraClass}` : ""}`,
    });
    item.createDiv({ text: value, cls: "project-forge-stat-value" });
    item.createDiv({ text: label, cls: "project-forge-stat-label" });
  }
}

function formatHealthLabel(health: ProjectScheduleHealth): string {
  switch (health) {
    case "on-track":
      return "On track";
    case "behind":
      return "Behind schedule";
    case "at-risk":
      return "At risk";
    case "overdue":
      return "Overdue";
    case "completed":
      return "Completed";
    case "unscheduled":
      return "Unscheduled";
  }
}
