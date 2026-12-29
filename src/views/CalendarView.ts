import {
  ItemView,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import {
  buildCalendarGrid,
  collectCalendarEvents,
  navigateCalendarAnchor,
  type CalendarDayCell,
  type CalendarEvent,
  type CalendarFilter,
  type CalendarViewMode,
} from "../core/KanbanCalendarEngine";
import type ProjectForgePlugin from "../main";
import { formatLocalDateToIso, isValidIsoDate } from "../utils/dates";

export const PROJECT_CALENDAR_VIEW_TYPE = "project-forge-calendar";
export const PROJECT_CALENDAR_ICON = "calendar";

export interface CalendarViewState extends Record<string, unknown> {
  mode?: CalendarViewMode;
  anchorDate?: string;
  projectId?: string;
}

/**
 * Interactive Calendar view supporting Monthly and Weekly grids populated from
 * the shared single-source-of-truth project, task, and milestone store.
 */
export class CalendarView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private mode: CalendarViewMode = "month";
  private anchorDate: string = formatLocalDateToIso(new Date());
  private filter: CalendarFilter = {
    search: "",
    projectId: "all",
    priority: "all",
    overdueOnly: false,
    showTasks: true,
    showMilestones: true,
    showProjectEvents: true,
  };

  private gridContainerEl: HTMLElement | null = null;
  private periodTitleEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_CALENDAR_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Forge Calendar";
  }

  getIcon(): string {
    return PROJECT_CALENDAR_ICON;
  }

  getState(): CalendarViewState {
    return {
      mode: this.mode,
      anchorDate: this.anchorDate,
      projectId: this.filter.projectId,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as CalendarViewState;
      if (s.mode === "month" || s.mode === "week") {
        this.mode = s.mode;
      }
      if (typeof s.anchorDate === "string" && isValidIsoDate(s.anchorDate)) {
        this.anchorDate = s.anchorDate;
      }
      if (typeof s.projectId === "string") {
        this.filter.projectId = s.projectId;
      }
    }
    await super.setState(state, result);
    this.refresh();
  }

  setProjectFilter(projectId: string): void {
    this.filter.projectId = projectId;
    this.refresh();
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => {
        this.renderGrid();
      }),
    );
    this.renderShell();
    this.renderGrid();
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
    this.renderGrid();
  }

  private renderShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-calendar-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge Calendar");

    // Top navigation bar
    const navBar = container.createDiv({ cls: "project-forge-gantt-toolbar" });
    const leftGroup = navBar.createDiv({
      cls: "project-forge-gantt-toolbar-group",
    });

    const navBtns = leftGroup.createDiv({ cls: "project-forge-segmented" });
    const prevBtn = navBtns.createEl("button", {
      text: "←",
      attr: { type: "button", "aria-label": "Previous period" },
    });
    prevBtn.addEventListener("click", () => {
      this.anchorDate = navigateCalendarAnchor(this.mode, this.anchorDate, -1);
      this.renderGrid();
    });

    const todayBtn = navBtns.createEl("button", {
      text: "Today",
      attr: { type: "button" },
    });
    todayBtn.addEventListener("click", () => {
      this.anchorDate = formatLocalDateToIso(new Date());
      this.renderGrid();
    });

    const nextBtn = navBtns.createEl("button", {
      text: "→",
      attr: { type: "button", "aria-label": "Next period" },
    });
    nextBtn.addEventListener("click", () => {
      this.anchorDate = navigateCalendarAnchor(this.mode, this.anchorDate, 1);
      this.renderGrid();
    });

    this.periodTitleEl = leftGroup.createEl("h2", {
      text: "",
      cls: "project-forge-title",
    });
    this.countBadgeEl = leftGroup.createSpan({
      text: "0 events",
      cls: "project-forge-badge",
    });

    const rightGroup = navBar.createDiv({
      cls: "project-forge-gantt-toolbar-group",
    });

    const modeGroup = rightGroup.createDiv({
      cls: "project-forge-segmented",
      attr: { role: "group", "aria-label": "Calendar view mode" },
    });
    const monthBtn = modeGroup.createEl("button", {
      text: "Month",
      cls: this.mode === "month" ? "is-active" : "",
      attr: { type: "button" },
    });
    monthBtn.addEventListener("click", () => {
      if (this.mode !== "month") {
        this.mode = "month";
        this.refresh();
      }
    });

    const weekBtn = modeGroup.createEl("button", {
      text: "Week",
      cls: this.mode === "week" ? "is-active" : "",
      attr: { type: "button" },
    });
    weekBtn.addEventListener("click", () => {
      if (this.mode !== "week") {
        this.mode = "week";
        this.refresh();
      }
    });

    const addTaskBtn = rightGroup.createEl("button", {
      text: "+ Task",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addTaskBtn.addEventListener("click", () => {
      const projectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewTaskModal(projectId);
    });

    const addMsBtn = rightGroup.createEl("button", {
      text: "+ Milestone",
      attr: { type: "button" },
    });
    addMsBtn.addEventListener("click", () => {
      const projectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewMilestoneModal(projectId);
    });

    // Filters bar (consistent with TaskListView & KanbanView)
    const controls = container.createDiv({
      cls: "project-forge-card project-forge-controls-panel",
    });
    const row1 = controls.createDiv({ cls: "project-forge-filter-row" });

    const searchInput = row1.createEl("input", {
      cls: "project-forge-search-input project-forge-select",
      attr: {
        type: "search",
        placeholder: "Search deadlines, milestones, projects...",
        "aria-label": "Search calendar events",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.renderGrid();
    });

    const projectSelect = row1.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter calendar by project" },
    });
    projectSelect.createEl("option", { value: "all", text: "All projects" });
    for (const project of this.plugin.projectService.getProjects()) {
      projectSelect.createEl("option", {
        value: project.id,
        text: project.name,
      });
    }
    projectSelect.value = this.filter.projectId ?? "all";
    projectSelect.addEventListener("change", () => {
      this.filter.projectId = projectSelect.value;
      this.renderGrid();
    });

    const prioritySelect = row1.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter calendar by task priority" },
    });
    prioritySelect.createEl("option", { value: "all", text: "All priorities" });
    for (const priority of this.plugin.settings.availablePriorities) {
      prioritySelect.createEl("option", { value: priority, text: priority });
    }
    prioritySelect.value = this.filter.priority ?? "all";
    prioritySelect.addEventListener("change", () => {
      this.filter.priority = prioritySelect.value;
      this.renderGrid();
    });

    const togglesRow = controls.createDiv({ cls: "project-forge-badge-row" });
    this.addFilterToggle(
      togglesRow,
      "Tasks",
      this.filter.showTasks !== false,
      (next) => {
        this.filter.showTasks = next;
        this.renderGrid();
      },
    );
    this.addFilterToggle(
      togglesRow,
      "Milestones",
      this.filter.showMilestones !== false,
      (next) => {
        this.filter.showMilestones = next;
        this.renderGrid();
      },
    );
    this.addFilterToggle(
      togglesRow,
      "Project dates",
      this.filter.showProjectEvents !== false,
      (next) => {
        this.filter.showProjectEvents = next;
        this.renderGrid();
      },
    );

    this.gridContainerEl = container.createDiv({
      cls: "project-forge-calendar-wrap",
    });
  }

  private addFilterToggle(
    parent: HTMLElement,
    label: string,
    initialValue: boolean,
    onChange: (next: boolean) => void,
  ): void {
    let active = initialValue;
    const btn = parent.createEl("button", {
      text: active ? `✓ ${label}` : label,
      cls: active ? "project-forge-pill is-active" : "project-forge-pill",
      attr: { type: "button", "aria-pressed": String(active) },
    });
    btn.addEventListener("click", () => {
      active = !active;
      btn.setText(active ? `✓ ${label}` : label);
      btn.setAttribute("aria-pressed", String(active));
      if (active) {
        btn.addClass("is-active");
      } else {
        btn.removeClass("is-active");
      }
      onChange(active);
    });
  }

  private renderGrid(): void {
    const wrap = this.gridContainerEl;
    if (!wrap) return;
    wrap.empty();

    const projects = this.plugin.projectService.getProjects();
    const tasks = this.plugin.taskService.getAllTasks();
    const milestones = this.plugin.milestoneService.getAllMilestones();

    const events = collectCalendarEvents(
      projects,
      tasks,
      milestones,
      this.filter,
      this.plugin.settings.availablePriorities,
    );

    const grid = buildCalendarGrid(
      this.mode,
      this.anchorDate,
      events,
      this.plugin.settings.calendarWeekStart,
    );

    if (this.periodTitleEl) {
      this.periodTitleEl.setText(grid.title);
    }
    if (this.countBadgeEl) {
      this.countBadgeEl.setText(
        `${grid.totalEvents} event${grid.totalEvents === 1 ? "" : "s"}`,
      );
    }

    const headerRow = wrap.createDiv({
      cls: "project-forge-calendar-weekdays",
    });
    for (const dayName of grid.weekdayHeaders) {
      headerRow.createDiv({
        text: dayName,
        cls: "project-forge-calendar-weekday",
      });
    }

    const cellsGrid = wrap.createDiv({
      cls:
        this.mode === "week"
          ? "project-forge-calendar-grid is-week"
          : "project-forge-calendar-grid is-month",
      attr: { role: "grid", "aria-label": grid.title },
    });

    for (const cell of grid.days) {
      this.renderDayCell(cellsGrid, cell);
    }
  }

  private renderDayCell(parent: HTMLElement, cell: CalendarDayCell): void {
    const classes = ["project-forge-calendar-cell"];
    if (!cell.isCurrentMonth) classes.push("is-outside");
    if (cell.isToday) classes.push("is-today");
    if (cell.isWeekend) classes.push("is-weekend");

    const cellEl = parent.createDiv({
      cls: classes.join(" "),
      attr: { role: "gridcell", "data-date": cell.date },
    });

    const top = cellEl.createDiv({ cls: "project-forge-calendar-cell-top" });
    top.createSpan({
      text: String(cell.dayNumber),
      cls: cell.isToday
        ? "project-forge-calendar-day-num is-today"
        : "project-forge-calendar-day-num",
    });

    const quickAdd = top.createEl("button", {
      cls: "project-forge-calendar-add-btn",
      attr: {
        type: "button",
        title: `Add task due ${cell.date}`,
        "aria-label": `Add task due ${cell.date}`,
      },
    });
    setIcon(quickAdd, "plus");
    quickAdd.addEventListener("click", () => {
      const projectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewTaskModal(projectId, {
        initialDueDate: cell.date,
      });
    });

    const eventsWrap = cellEl.createDiv({
      cls: "project-forge-calendar-events",
    });
    for (const event of cell.events) {
      this.renderEventChip(eventsWrap, event);
    }
  }

  private renderEventChip(parent: HTMLElement, event: CalendarEvent): void {
    const classes = ["project-forge-calendar-event", `is-kind-${event.kind}`];
    if (event.isOverdue) classes.push("is-overdue");
    if (event.status === "done" || event.status === "achieved") {
      classes.push("is-completed");
    }

    const prefix =
      event.kind === "milestone"
        ? "◆ "
        : event.kind === "project-start"
          ? "▶ "
          : event.kind === "project-end"
            ? "■ "
            : event.status === "done"
              ? "✓ "
              : "• ";

    const btn = parent.createEl("button", {
      text: `${prefix}${event.title}`,
      cls: classes.join(" "),
      attr: {
        type: "button",
        title: `${event.projectName} · ${event.title} (${event.status})`,
      },
    });

    btn.addEventListener("click", () => {
      if (event.kind === "task-due" && event.taskId) {
        const task = this.plugin.taskService
          .getTasksForProject(event.projectId)
          .find((t) => t.id === event.taskId);
        if (task) {
          this.plugin.openEditTaskModal(task);
          return;
        }
      }
      if (event.kind === "milestone" && event.milestoneId) {
        const milestone = this.plugin.milestoneService
          .getMilestonesForProject(event.projectId)
          .find((m) => m.id === event.milestoneId);
        if (milestone) {
          this.plugin.openEditMilestoneModal(milestone);
          return;
        }
      }
      void this.plugin.openProjectDashboard(event.projectId);
    });
  }
}
