import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import {
  buildKanbanBoard,
  getKanbanTransitionUpdate,
  type KanbanColumnData,
} from "../core/KanbanCalendarEngine";
import { isTaskOverdue } from "../core/TaskMilestoneParser";
import type ProjectForgePlugin from "../main";
import {
  TASK_CATEGORIES,
  type TaskFilter,
  type TaskRecord,
  type TaskStatus,
} from "../models/types";

export const PROJECT_KANBAN_VIEW_TYPE = "project-forge-kanban";
export const PROJECT_KANBAN_ICON = "kanban";

export interface KanbanViewState extends Record<string, unknown> {
  projectId?: string;
}

interface DragPayload {
  projectId: string;
  taskId: string;
}

/**
 * Interactive Kanban Board view backed by the shared Markdown task store.
 * Supports configurable columns (with optional WIP limits), drag-and-drop card
 * transitions, keyboard-accessible quick-move, task filtering, priority
 * indicators, due dates, and quick task editing.
 */
export class KanbanView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];
  private activeDragPayload: DragPayload | null = null;

  private filter: TaskFilter = {
    search: "",
    projectId: "all",
    priority: "all",
    overdueOnly: false,
  };

  private boardContainerEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_KANBAN_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Forge Kanban";
  }

  getIcon(): string {
    return PROJECT_KANBAN_ICON;
  }

  getState(): KanbanViewState {
    return {
      projectId: this.filter.projectId,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (
      typeof state === "object" &&
      state !== null &&
      "projectId" in state &&
      typeof (state as KanbanViewState).projectId === "string"
    ) {
      this.filter.projectId = (state as KanbanViewState).projectId;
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
        this.renderBoard();
      }),
    );
    this.renderShell();
    this.renderBoard();
  }

  async onClose(): Promise<void> {
    this.activeDragPayload = null;
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    this.renderShell();
    this.renderBoard();
  }

  private renderShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-kanban-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge Kanban Board");

    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_KANBAN_ICON);

    const headingWrap = titleGroup.createDiv();
    const headingRow = headingWrap.createDiv({
      cls: "project-forge-explorer-title",
    });
    headingRow.createEl("h2", {
      text: "Kanban Board",
      cls: "project-forge-title",
    });
    this.countBadgeEl = headingRow.createSpan({
      cls: "project-forge-badge",
      text: "0",
    });
    headingWrap.createEl("p", {
      text: "Drag cards between columns to update task status directly in Markdown.",
      cls: "project-forge-subtitle",
    });

    const newBtn = header.createEl("button", {
      text: "+ New task",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    newBtn.addEventListener("click", () => {
      const projectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewTaskModal(projectId);
    });

    // Filter toolbar (consistent with TaskListView & CalendarView)
    const controls = container.createDiv({
      cls: "project-forge-card project-forge-controls-panel",
    });

    const row = controls.createDiv({ cls: "project-forge-filter-row" });

    const searchInput = row.createEl("input", {
      cls: "project-forge-search-input project-forge-select",
      attr: {
        type: "search",
        placeholder: "Search tasks, owners, linked notes...",
        "aria-label": "Search Kanban tasks",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.renderBoard();
    });

    const projectSelect = row.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter Kanban by project" },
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
      this.renderBoard();
    });

    const prioritySelect = row.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter Kanban by priority" },
    });
    prioritySelect.createEl("option", { value: "all", text: "All priorities" });
    for (const priority of this.plugin.settings.availablePriorities) {
      prioritySelect.createEl("option", { value: priority, text: priority });
    }
    prioritySelect.value = this.filter.priority ?? "all";
    prioritySelect.addEventListener("change", () => {
      this.filter.priority = prioritySelect.value;
      this.renderBoard();
    });

    const categorySelect = row.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter Kanban by category" },
    });
    categorySelect.createEl("option", { value: "all", text: "All categories" });
    for (const cat of TASK_CATEGORIES) {
      categorySelect.createEl("option", {
        value: cat,
        text: cat.charAt(0).toUpperCase() + cat.slice(1),
      });
    }
    categorySelect.value = this.filter.category ?? "all";
    categorySelect.addEventListener("change", () => {
      this.filter.category = categorySelect.value;
      this.renderBoard();
    });

    const overdueBtn = row.createEl("button", {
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
      this.renderBoard();
    });

    this.boardContainerEl = container.createDiv({
      cls: "project-forge-kanban-board-wrap",
    });
  }

  private renderBoard(): void {
    const wrap = this.boardContainerEl;
    if (!wrap) return;
    wrap.empty();

    const allTasks = this.plugin.taskService.getAllTasks();
    const board = buildKanbanBoard(
      allTasks,
      this.plugin.settings.kanbanColumns,
      this.filter,
      this.plugin.settings.availablePriorities,
    );

    if (this.countBadgeEl) {
      this.countBadgeEl.setText(
        board.totalVisibleTasks === allTasks.length
          ? String(allTasks.length)
          : `${board.totalVisibleTasks}/${allTasks.length}`,
      );
    }

    const columnsRow = wrap.createDiv({
      cls: "project-forge-kanban-columns",
      attr: { role: "list", "aria-label": "Kanban columns" },
    });

    for (const column of board.columns) {
      this.renderColumn(columnsRow, column);
    }

    if (board.unmappedTasks.length > 0) {
      const note = wrap.createDiv({ cls: "project-forge-hint" });
      note.setText(
        `${board.unmappedTasks.length} task(s) have a status not mapped to a visible Kanban column (configure columns in Settings → Project Forge).`,
      );
    }
  }

  private renderColumn(parent: HTMLElement, column: KanbanColumnData): void {
    const colEl = parent.createDiv({
      cls: `project-forge-kanban-col${column.isOverWipLimit ? " is-over-wip" : ""}`,
      attr: {
        role: "listitem",
        "data-status": column.config.status,
      },
    });

    const header = colEl.createDiv({ cls: "project-forge-kanban-col-header" });
    const titleWrap = header.createDiv({ cls: "project-forge-explorer-title" });
    titleWrap.createEl("h3", {
      text: column.config.title,
      cls: "project-forge-kanban-col-title",
    });

    const countText =
      column.config.wipLimit !== null
        ? `${column.tasks.length}/${column.config.wipLimit}`
        : String(column.tasks.length);
    titleWrap.createSpan({
      text: countText,
      cls: column.isOverWipLimit
        ? "project-forge-pill project-forge-overdue"
        : "project-forge-badge",
    });

    const addBtn = header.createEl("button", {
      cls: "project-forge-icon-btn",
      attr: {
        type: "button",
        title: `Add task to ${column.config.title}`,
        "aria-label": `Add task to ${column.config.title}`,
      },
    });
    setIcon(addBtn, "plus");
    addBtn.addEventListener("click", () => {
      const projectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewTaskModal(projectId, {
        initialStatus: column.config.status,
      });
    });

    const cardsList = colEl.createDiv({
      cls: "project-forge-kanban-cards",
      attr: { role: "list" },
    });

    // Drop target handlers
    colEl.addEventListener("dragover", (evt: DragEvent) => {
      evt.preventDefault();
      colEl.addClass("is-drag-over");
    });

    colEl.addEventListener("dragleave", (evt: DragEvent) => {
      if (evt.relatedTarget && colEl.contains(evt.relatedTarget as Node)) {
        return;
      }
      colEl.removeClass("is-drag-over");
    });

    colEl.addEventListener("drop", (evt: DragEvent) => {
      evt.preventDefault();
      colEl.removeClass("is-drag-over");

      let payload = this.activeDragPayload;
      if (!payload && evt.dataTransfer) {
        const raw = evt.dataTransfer.getData(
          "application/x-project-forge-task",
        );
        if (raw) {
          try {
            payload = JSON.parse(raw) as DragPayload;
          } catch {
            payload = null;
          }
        }
      }
      this.activeDragPayload = null;
      if (!payload) return;

      void this.moveTaskToStatus(
        payload.projectId,
        payload.taskId,
        column.config.status,
      );
    });

    if (column.tasks.length === 0) {
      cardsList.createDiv({
        text: "Drop tasks here",
        cls: "project-forge-kanban-empty-slot",
      });
      return;
    }

    for (const task of column.tasks) {
      this.renderCard(cardsList, task);
    }
  }

  private renderCard(parent: HTMLElement, task: TaskRecord): void {
    const card = parent.createDiv({
      cls: `project-forge-kanban-card is-priority-${sanitizeCssToken(task.priority)}${task.status === "done" ? " is-completed" : ""}`,
      attr: {
        role: "listitem",
        draggable: "true",
        "data-task-id": task.id,
      },
    });

    card.addEventListener("dragstart", (evt: DragEvent) => {
      const payload: DragPayload = {
        projectId: task.projectId,
        taskId: task.id,
      };
      this.activeDragPayload = payload;
      card.addClass("is-dragging");
      if (evt.dataTransfer) {
        evt.dataTransfer.effectAllowed = "move";
        evt.dataTransfer.setData(
          "application/x-project-forge-task",
          JSON.stringify(payload),
        );
      }
    });

    card.addEventListener("dragend", () => {
      this.activeDragPayload = null;
      card.removeClass("is-dragging");
    });

    const titleBtn = card.createEl("button", {
      text: task.title,
      cls: "project-forge-list-card-title",
      attr: { type: "button", title: "Click to edit task" },
    });
    titleBtn.addEventListener("click", () => {
      this.plugin.openEditTaskModal(task);
    });

    if (task.description) {
      card.createDiv({
        text: task.description,
        cls: "project-forge-item-desc",
      });
    }

    const badges = card.createDiv({ cls: "project-forge-badge-row" });
    const category = task.category ?? "task";
    badges.createSpan({
      text: category,
      cls: `project-forge-pill project-forge-task-cat-${sanitizeCssToken(category)}`,
    });
    badges.createSpan({
      text: task.priority,
      cls: `project-forge-pill project-forge-priority-${sanitizeCssToken(task.priority)}`,
    });

    if (task.dueDate) {
      const overdue = isTaskOverdue(task);
      badges.createSpan({
        text: overdue ? `Overdue: ${task.dueDate}` : task.dueDate,
        cls: overdue
          ? "project-forge-pill project-forge-overdue"
          : "project-forge-badge",
      });
    }

    if (task.owner) {
      badges.createSpan({ text: task.owner, cls: "project-forge-badge" });
    }

    if (this.filter.projectId === "all") {
      const project = this.plugin.projectService.getProjectById(task.projectId);
      if (project) {
        const projBtn = badges.createEl("button", {
          text: project.name,
          cls: "project-forge-link-btn",
          attr: { type: "button" },
        });
        projBtn.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(project.id);
        });
      }
    }

    if (task.progress > 0 && task.status !== "done") {
      const progressWrap = card.createDiv({
        cls: "project-forge-progress-compact",
      });
      const track = progressWrap.createDiv({
        cls: "project-forge-progress-track",
      });
      const fill = track.createDiv({ cls: "project-forge-progress-fill" });
      fill.style.width = `${task.progress}%`;
      progressWrap.createSpan({
        text: `${task.progress}%`,
        cls: "project-forge-progress-label",
      });
    }

    // Accessible quick controls: move status dropdown + Edit + Delete
    const footer = card.createDiv({ cls: "project-forge-kanban-card-footer" });

    const moveSelect = footer.createEl("select", {
      cls: "dropdown project-forge-kanban-move-select",
      attr: { "aria-label": `Move "${task.title}" to column` },
    });
    for (const col of this.plugin.settings.kanbanColumns) {
      moveSelect.createEl("option", { value: col.status, text: col.title });
    }
    moveSelect.value = task.status;
    moveSelect.addEventListener("change", () => {
      void this.moveTaskToStatus(
        task.projectId,
        task.id,
        moveSelect.value as TaskStatus,
      );
    });

    const actions = footer.createDiv({ cls: "project-forge-item-actions" });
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

  private async moveTaskToStatus(
    projectId: string,
    taskId: string,
    targetStatus: TaskStatus,
  ): Promise<void> {
    const task = this.plugin.taskService
      .getTasksForProject(projectId)
      .find((t) => t.id === taskId);
    if (!task || task.status === targetStatus) {
      return;
    }

    const update = getKanbanTransitionUpdate(task, targetStatus);
    try {
      await this.plugin.taskService.updateTask(projectId, taskId, update);
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Unable to move task.",
      );
    }
  }
}

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
