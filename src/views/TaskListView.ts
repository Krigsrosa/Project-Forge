import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import { isTaskOverdue } from "../core/TaskMilestoneParser";
import type ProjectForgePlugin from "../main";
import {
  TASK_STATUSES,
  type TaskFilter,
  type TaskGroupBy,
  type TaskRecord,
  type TaskSortField,
  type TaskSortOptions,
} from "../models/types";

export const PROJECT_TASKS_VIEW_TYPE = "project-forge-tasks";
export const PROJECT_TASKS_ICON = "check-square";

export interface TaskListViewState extends Record<string, unknown> {
  projectId?: string;
}

/**
 * Interactive Task List view supporting search, filtering, sorting, grouping,
 * inline completion toggling, dependency display, and linked-note navigation.
 */
export class TaskListView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private filter: TaskFilter = {
    search: "",
    projectId: "all",
    status: "all",
    priority: "all",
    overdueOnly: false,
  };
  private sort: TaskSortOptions = {
    field: "dueDate",
    direction: "asc",
  };
  private groupBy: TaskGroupBy = "status";

  private listContainerEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_TASKS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Forge Tasks";
  }

  getIcon(): string {
    return PROJECT_TASKS_ICON;
  }

  getState(): TaskListViewState {
    return {
      projectId: this.filter.projectId,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (
      typeof state === "object" &&
      state !== null &&
      "projectId" in state &&
      typeof (state as TaskListViewState).projectId === "string"
    ) {
      this.filter.projectId = (state as TaskListViewState).projectId;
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
        this.refresh();
      }),
    );
    this.renderShell();
    this.renderTaskList();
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
    this.renderTaskList();
  }

  private renderShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge Tasks");

    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_TASKS_ICON);

    const headingWrap = titleGroup.createDiv();
    const headingRow = headingWrap.createDiv({
      cls: "project-forge-explorer-title",
    });
    headingRow.createEl("h2", { text: "Tasks", cls: "project-forge-title" });
    this.countBadgeEl = headingRow.createSpan({
      cls: "project-forge-badge",
      text: "0",
    });
    headingWrap.createEl("p", {
      text: "All Markdown tasks across your Project Forge projects.",
      cls: "project-forge-subtitle",
    });

    const newBtn = header.createEl("button", {
      text: "New task",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    newBtn.addEventListener("click", () => {
      const targetProjectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewTaskModal(targetProjectId);
    });

    // Controls bar
    const controls = container.createDiv({
      cls: "project-forge-card project-forge-controls-panel",
    });

    const searchInput = controls.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search tasks, descriptions, owners, linked notes...",
        "aria-label": "Search tasks",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.renderTaskList();
    });

    const row1 = controls.createDiv({ cls: "project-forge-filter-row" });

    const projectSelect = row1.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter by project" },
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
      this.renderTaskList();
    });

    const statusSelect = row1.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter by status" },
    });
    statusSelect.createEl("option", { value: "all", text: "All statuses" });
    for (const status of TASK_STATUSES) {
      statusSelect.createEl("option", { value: status, text: status });
    }
    statusSelect.value = this.filter.status ?? "all";
    statusSelect.addEventListener("change", () => {
      this.filter.status = statusSelect.value;
      this.renderTaskList();
    });

    const prioritySelect = row1.createEl("select", {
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
      this.renderTaskList();
    });

    const row2 = controls.createDiv({ cls: "project-forge-filter-row" });

    const groupSelect = row2.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Group tasks by" },
    });
    const groupOptions: Array<{ value: TaskGroupBy; label: string }> = [
      { value: "none", label: "Group: None" },
      { value: "status", label: "Group: Status" },
      { value: "priority", label: "Group: Priority" },
      { value: "owner", label: "Group: Owner" },
      { value: "project", label: "Group: Project" },
    ];
    for (const opt of groupOptions) {
      groupSelect.createEl("option", { value: opt.value, text: opt.label });
    }
    groupSelect.value = this.groupBy;
    groupSelect.addEventListener("change", () => {
      this.groupBy = groupSelect.value as TaskGroupBy;
      this.renderTaskList();
    });

    const sortSelect = row2.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Sort tasks by" },
    });
    const sortOptions: Array<{ value: TaskSortField; label: string }> = [
      { value: "dueDate", label: "Sort: Due date" },
      { value: "startDate", label: "Sort: Start date" },
      { value: "priority", label: "Sort: Priority" },
      { value: "status", label: "Sort: Status" },
      { value: "progress", label: "Sort: Progress" },
      { value: "title", label: "Sort: Title" },
    ];
    for (const opt of sortOptions) {
      sortSelect.createEl("option", { value: opt.value, text: opt.label });
    }
    sortSelect.value = this.sort.field;
    sortSelect.addEventListener("change", () => {
      this.sort.field = sortSelect.value as TaskSortField;
      this.renderTaskList();
    });

    const overdueBtn = row2.createEl("button", {
      text: this.filter.overdueOnly ? "Overdue: ON" : "Overdue only",
      cls: this.filter.overdueOnly ? "mod-cta" : "",
      attr: { type: "button" },
    });
    overdueBtn.addEventListener("click", () => {
      this.filter.overdueOnly = !this.filter.overdueOnly;
      overdueBtn.setText(
        this.filter.overdueOnly ? "Overdue: ON" : "Overdue only",
      );
      if (this.filter.overdueOnly) {
        overdueBtn.addClass("mod-cta");
      } else {
        overdueBtn.removeClass("mod-cta");
      }
      this.renderTaskList();
    });

    this.listContainerEl = container.createDiv({
      cls: "project-forge-task-groups",
    });
  }

  private renderTaskList(): void {
    const listEl = this.listContainerEl;
    if (!listEl) return;
    listEl.empty();

    const allTasks = this.plugin.taskService.getAllTasks();
    const visibleTasks = this.plugin.taskService.getAllTasks(
      this.filter,
      this.sort,
    );

    if (this.countBadgeEl) {
      this.countBadgeEl.setText(
        visibleTasks.length === allTasks.length
          ? String(allTasks.length)
          : `${visibleTasks.length}/${allTasks.length}`,
      );
    }

    if (visibleTasks.length === 0) {
      const empty = listEl.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text:
          allTasks.length > 0
            ? "No tasks match your current filters."
            : "No tasks yet. Create your first task or add Markdown checkboxes to a project note.",
      });
      return;
    }

    const groups = this.plugin.taskService.groupTasks(
      visibleTasks,
      this.groupBy,
    );
    for (const group of groups) {
      const section = listEl.createDiv({ cls: "project-forge-card" });
      if (this.groupBy !== "none") {
        const heading = section.createDiv({
          cls: "project-forge-group-header",
        });
        heading.createEl("h3", {
          text: group.label,
          cls: "project-forge-section-title",
        });
        heading.createSpan({
          text: String(group.tasks.length),
          cls: "project-forge-badge",
        });
      }

      const itemsWrap = section.createDiv({
        cls: "project-forge-item-list",
        attr: { role: "list" },
      });
      for (const task of group.tasks) {
        this.renderTaskRow(itemsWrap, task);
      }
    }
  }

  private renderTaskRow(parent: HTMLElement, task: TaskRecord): void {
    const row = parent.createDiv({
      cls: `project-forge-item-row${task.status === "done" ? " is-completed" : ""}`,
      attr: { role: "listitem" },
    });

    const left = row.createDiv({ cls: "project-forge-item-main" });

    const checkBtn = left.createEl("button", {
      cls: "project-forge-checkbox-btn",
      attr: {
        type: "button",
        "aria-label":
          task.status === "done"
            ? `Mark "${task.title}" incomplete`
            : `Complete "${task.title}"`,
      },
    });
    setIcon(checkBtn, task.status === "done" ? "check-square" : "square");
    checkBtn.addEventListener("click", () => {
      void this.plugin.taskService.toggleTaskCompletion(
        task.projectId,
        task.id,
      );
    });

    const content = left.createDiv({ cls: "project-forge-item-content" });
    content.createDiv({
      text: task.title,
      cls: "project-forge-item-title",
    });

    if (task.description) {
      content.createDiv({
        text: task.description,
        cls: "project-forge-item-desc",
      });
    }

    const metaRow = content.createDiv({ cls: "project-forge-badge-row" });
    const project = this.plugin.projectService.getProjectById(task.projectId);
    if (project && this.filter.projectId === "all") {
      const projBtn = metaRow.createEl("button", {
        text: project.name,
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      projBtn.addEventListener("click", () => {
        void this.plugin.openProjectDashboard(project.id);
      });
    }

    metaRow.createSpan({
      text: task.category ?? "task",
      cls: `project-forge-pill project-forge-task-cat-${sanitizeCssToken(task.category ?? "task")}`,
    });
    metaRow.createSpan({
      text: task.status,
      cls: `project-forge-pill project-forge-status-${sanitizeCssToken(task.status)}`,
    });
    metaRow.createSpan({
      text: task.priority,
      cls: `project-forge-pill project-forge-priority-${sanitizeCssToken(task.priority)}`,
    });
    if (task.progress > 0 && task.status !== "done") {
      metaRow.createSpan({
        text: `${task.progress}%`,
        cls: "project-forge-badge",
      });
    }
    if (task.dueDate) {
      const overdue = isTaskOverdue(task);
      metaRow.createSpan({
        text: overdue ? `Overdue: ${task.dueDate}` : `Due: ${task.dueDate}`,
        cls: overdue
          ? "project-forge-pill project-forge-overdue"
          : "project-forge-badge",
      });
    }
    if (task.owner) {
      metaRow.createSpan({
        text: task.owner,
        cls: "project-forge-badge",
      });
    }
    if (task.dependencies.length > 0) {
      metaRow.createSpan({
        text: `Depends: ${task.dependencies.join(", ")}`,
        cls: "project-forge-badge",
      });
    }
    for (const note of task.relatedNotes) {
      const noteBtn = metaRow.createEl("button", {
        text: `[[${note}]]`,
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      noteBtn.addEventListener("click", () => {
        void this.plugin.taskService.openLinkedNote(task.projectId, note);
      });
    }

    const actions = row.createDiv({ cls: "project-forge-item-actions" });
    const editBtn = actions.createEl("button", {
      text: "Edit",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    editBtn.addEventListener("click", () => {
      this.plugin.openEditTaskModal(task);
    });

    const delBtn = actions.createEl("button", {
      text: "Delete",
      cls: "project-forge-link-btn project-forge-danger-link",
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void this.plugin.taskService
        .deleteTask(task.projectId, task.id)
        .then((deleted) => {
          if (deleted) {
            new Notice(`Deleted task "${task.title}".`);
          }
        });
    });
  }
}

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
