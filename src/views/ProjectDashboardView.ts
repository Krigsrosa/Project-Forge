import {
  ItemView,
  Notice,
  setIcon,
  TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import { isTaskOverdue } from "../core/TaskMilestoneParser";
import type ProjectForgePlugin from "../main";
import { confirmAction } from "./ConfirmModal";
import { GalleryLightboxModal } from "./GalleryLightboxModal";
import { runSafeAsync, safeExternalHref } from "./ViewHelpers";
import type {
  GalleryItemKind,
  GallerySourceKind,
  MilestoneRecord,
  ProjectProgressSummary,
  ProjectRecord,
  TaskRecord,
  UnifiedGalleryItem,
} from "../models/types";

export const PROJECT_DASHBOARD_VIEW_TYPE = "project-forge-dashboard";
export const PROJECT_DASHBOARD_ICON = "layout-dashboard";

export interface ProjectDashboardState extends Record<string, unknown> {
  projectId?: string;
}

/**
 * Main Project Dashboard view displaying project metadata, dates, progress
 * summary (manual override or auto task-based calculation), interactive task
 * and milestone lists, description, related notes, and preserved custom YAML.
 */
export class ProjectDashboardView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private selectedProjectId: string | null = null;
  private galleryKindFilter: "all" | GalleryItemKind = "all";
  private gallerySourceFilter: "all" | GallerySourceKind = "all";
  private unsubscribeEvents: Array<() => void> = [];

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    const project = this.getActiveProject();
    return project ? `Dashboard: ${project.name}` : "Project Dashboard";
  }

  getIcon(): string {
    return PROJECT_DASHBOARD_ICON;
  }

  getState(): ProjectDashboardState {
    return {
      projectId: this.selectedProjectId ?? undefined,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (
      typeof state === "object" &&
      state !== null &&
      "projectId" in state &&
      typeof (state as ProjectDashboardState).projectId === "string"
    ) {
      this.selectedProjectId =
        (state as ProjectDashboardState).projectId ?? null;
    }
    await super.setState(state, result);
    this.render();
  }

  setProjectId(projectId: string | null): void {
    this.selectedProjectId = projectId;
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
    this.contentEl.empty();
  }

  refresh(): void {
    this.render();
  }

  private getActiveProject(): ProjectRecord | null {
    if (this.selectedProjectId) {
      const match = this.plugin.projectService.getProjectById(
        this.selectedProjectId,
      );
      if (match) {
        return match;
      }
    }

    const projects = this.plugin.projectService.getProjects();
    return projects[0] ?? null;
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.addClass("project-forge-dashboard");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Dashboard");

    const allProjects = this.plugin.projectService.getProjects();
    const project = this.getActiveProject();

    this.renderTopBar(container, allProjects, project);

    if (!project) {
      this.renderNoProjectState(container);
      return;
    }

    this.selectedProjectId = project.id;

    const tasks = this.plugin.taskService.getTasksForProject(project.id);
    const milestones = this.plugin.milestoneService.getMilestonesForProject(
      project.id,
    );
    const summary = this.plugin.taskService.getProjectProgressSummary(
      project.id,
    );

    this.renderProjectHeader(container, project);
    this.renderQuickActionsBar(container, project);
    if (summary) {
      this.renderProgressSummaryCard(container, project, summary);
    }
    this.renderTasksSection(container, project, tasks);
    this.renderMilestonesSection(container, project, milestones);
    this.renderDescriptionCard(container, project);
    this.renderMetadataCard(container, project);
    this.renderRelatedNotesCard(container, project);
    this.renderGalleryCard(container, project);
    this.renderExternalLinksCard(container, project);
    this.renderCustomPropertiesCard(container, project);
  }

  private renderTopBar(
    container: HTMLElement,
    allProjects: readonly ProjectRecord[],
    activeProject: ProjectRecord | null,
  ): void {
    const bar = container.createDiv({ cls: "project-forge-dashboard-bar" });

    const switcherWrap = bar.createDiv({ cls: "project-forge-switcher" });
    switcherWrap.createEl("label", {
      text: "Project",
      cls: "project-forge-meta-label",
      attr: { for: "pf-dashboard-project-select" },
    });

    const select = switcherWrap.createEl("select", {
      cls: "dropdown",
      attr: { id: "pf-dashboard-project-select" },
    });

    if (allProjects.length === 0) {
      select.createEl("option", { value: "", text: "No projects indexed" });
      select.disabled = true;
    } else {
      for (const item of allProjects) {
        select.createEl("option", { value: item.id, text: item.name });
      }
      select.value = activeProject?.id ?? allProjects[0]!.id;
      select.addEventListener("change", () => {
        this.selectedProjectId = select.value;
        this.render();
      });
    }

    const actions = bar.createDiv({ cls: "project-forge-dashboard-actions" });

    if (activeProject) {
      const editBtn = actions.createEl("button", {
        text: "Edit project",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditProjectModal(activeProject);
      });

      const openNoteBtn = actions.createEl("button", {
        text: "Open note",
        attr: { type: "button" },
      });
      openNoteBtn.addEventListener("click", () => {
        void this.plugin.projectService.openProjectNote(activeProject.filePath);
      });

      const ganttBtn = actions.createEl("button", {
        text: "Gantt",
        attr: { type: "button" },
      });
      ganttBtn.addEventListener("click", () => {
        void this.plugin.openGanttView(activeProject.id);
      });

      const kanbanBtn = actions.createEl("button", {
        text: "Kanban",
        attr: { type: "button" },
      });
      kanbanBtn.addEventListener("click", () => {
        void this.plugin.openKanbanView(activeProject.id);
      });

      const calendarBtn = actions.createEl("button", {
        text: "Calendar",
        attr: { type: "button" },
      });
      calendarBtn.addEventListener("click", () => {
        void this.plugin.openCalendarView(activeProject.id);
      });

      const knowledgeBtn = actions.createEl("button", {
        text: "Knowledge",
        attr: { type: "button" },
      });
      knowledgeBtn.addEventListener("click", () => {
        void this.plugin.openKnowledgeView(activeProject.id);
      });

      const controlBtn = actions.createEl("button", {
        text: "Control & Reports",
        attr: { type: "button" },
      });
      controlBtn.addEventListener("click", () => {
        void this.plugin.openAdvancedPmView(activeProject.id);
      });

      const linksBtn = actions.createEl("button", {
        text: "External Links",
        attr: { type: "button" },
      });
      linksBtn.addEventListener("click", () => {
        void this.plugin.openIntegrationsView(activeProject.id, "links");
      });

      const automationBtn = actions.createEl("button", {
        text: "Automation",
        attr: { type: "button" },
      });
      automationBtn.addEventListener("click", () => {
        void this.plugin.openAutomationView(activeProject.id);
      });
    }

    const portfolioBtn = actions.createEl("button", {
      text: "Portfolio",
      attr: { type: "button" },
    });
    portfolioBtn.addEventListener("click", () => {
      void this.plugin.openPortfolioView();
    });

    const newBtn = actions.createEl("button", {
      text: "New project",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    newBtn.addEventListener("click", () => {
      this.plugin.openNewProjectWizard();
    });
  }

  private renderQuickActionsBar(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const bar = container.createDiv({
      cls: "project-forge-card project-forge-quick-actions",
    });

    bar.createSpan({
      text: "Quick actions:",
      cls: "project-forge-meta-label",
    });

    const meetingBtn = bar.createEl("button", {
      text: "+ Meeting note",
      attr: { type: "button" },
    });
    meetingBtn.addEventListener("click", () => {
      this.plugin.openQuickNoteModal("meeting", project.id);
    });

    const analysisBtn = bar.createEl("button", {
      text: "+ Analysis note",
      attr: { type: "button" },
    });
    analysisBtn.addEventListener("click", () => {
      this.plugin.openQuickNoteModal("analysis", project.id);
    });

    const labBtn = bar.createEl("button", {
      text: "+ Lab test",
      attr: { type: "button" },
    });
    labBtn.addEventListener("click", () => {
      this.plugin.openNewLabTestModal(project.id);
    });

    const decisionBtn = bar.createEl("button", {
      text: "+ Decision",
      attr: { type: "button" },
    });
    decisionBtn.addEventListener("click", () => {
      this.plugin.openNewDecisionModal(project.id);
    });

    const unfiled = this.plugin.projectService.findRelatedUnfiledNotes(project);
    const organizeBtn = bar.createEl("button", {
      text:
        unfiled.length > 0
          ? `Organize related notes (${unfiled.length})`
          : "Organize related notes",
      attr: { type: "button" },
    });
    organizeBtn.addEventListener("click", () => {
      this.plugin.promptMoveRelatedNotesIfAny(project, true);
    });
  }

  private renderNoProjectState(container: HTMLElement): void {
    const card = container.createDiv({
      cls: "project-forge-card project-forge-empty",
    });
    card.createEl("h3", {
      text: "No projects found yet",
      cls: "project-forge-section-title",
    });
    card.createEl("p", {
      text: "Create a new project using the wizard or add `type: project` to the YAML frontmatter of an existing Markdown note.",
      cls: "project-forge-body",
    });
  }

  private renderProjectHeader(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });

    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_DASHBOARD_ICON);

    const headingWrap = titleGroup.createDiv();
    headingWrap.createEl("h2", {
      text: project.name,
      cls: "project-forge-title",
    });

    const badgeRow = headingWrap.createDiv({ cls: "project-forge-badge-row" });
    badgeRow.createSpan({
      text: project.status,
      cls: `project-forge-pill project-forge-status-${sanitizeCssToken(project.status)}`,
    });
    badgeRow.createSpan({
      text: `Priority: ${project.priority}`,
      cls: `project-forge-pill project-forge-priority-${sanitizeCssToken(project.priority)}`,
    });
    if (project.startDate || project.endDate) {
      badgeRow.createSpan({
        text: `${project.startDate ?? "No start"} → ${project.endDate ?? "No end"}`,
        cls: "project-forge-badge",
      });
    }

    header.createSpan({
      text: project.id,
      cls: "project-forge-badge",
      attr: {
        title: project.hasExplicitId
          ? "Stable persisted project ID"
          : "Derived ID (save metadata to persist in YAML)",
      },
    });
  }

  private renderProgressSummaryCard(
    container: HTMLElement,
    project: ProjectRecord,
    summary: ProjectProgressSummary,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const top = card.createDiv({ cls: "project-forge-progress-header" });
    top.createEl("h3", {
      text: "Project progress summary",
      cls: "project-forge-section-title",
    });

    const modeLabel =
      summary.mode === "manual"
        ? `Manual override (auto: ${summary.autoProgress !== null ? `${summary.autoProgress}%` : "n/a"})`
        : summary.autoProgress !== null
          ? "Auto-calculated from tasks"
          : "No tasks yet";

    top.createSpan({
      text:
        summary.effectiveProgress !== null
          ? `${summary.effectiveProgress}% · ${modeLabel}`
          : modeLabel,
      cls: "project-forge-meta-label",
    });

    const track = card.createDiv({
      cls: "project-forge-progress-track project-forge-progress-track-lg",
      attr: {
        role: "progressbar",
        "aria-valuenow": String(summary.effectiveProgress ?? 0),
        "aria-valuemin": "0",
        "aria-valuemax": "100",
      },
    });
    const fill = track.createDiv({ cls: "project-forge-progress-fill" });
    fill.style.width = `${summary.effectiveProgress ?? 0}%`;

    const stats = card.createDiv({
      cls: "project-forge-stat-row project-forge-stat-row-spaced",
    });
    this.addStat(
      stats,
      "Tasks done",
      `${summary.completedTasks}/${summary.activeTasks}`,
    );
    this.addStat(stats, "In progress", String(summary.inProgressTasks));
    this.addStat(stats, "Blocked", String(summary.blockedTasks));
    this.addStat(stats, "Overdue", String(summary.overdueTasks));
    this.addStat(
      stats,
      "Milestones",
      `${summary.achievedMilestones}/${summary.totalMilestones}`,
    );

    if (summary.mode === "manual") {
      const actionRow = card.createDiv({ cls: "project-forge-action-row" });
      const clearBtn = actionRow.createEl("button", {
        text: "Switch to auto progress",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        void this.plugin.projectService
          .updateProject(project.id, { progress: null })
          .then(() => {
            new Notice(
              "Cleared manual progress override; using task-calculated progress.",
            );
          });
      });
    }
  }

  private renderTasksSection(
    container: HTMLElement,
    project: ProjectRecord,
    tasks: readonly TaskRecord[],
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const header = card.createDiv({ cls: "project-forge-progress-header" });
    header.createEl("h3", {
      text: `Tasks (${tasks.length})`,
      cls: "project-forge-section-title",
    });

    const actions = header.createDiv({
      cls: "project-forge-dashboard-actions",
    });
    const fullViewBtn = actions.createEl("button", {
      text: "Full task list",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    fullViewBtn.addEventListener("click", () => {
      void this.plugin.openTaskListView(project.id);
    });

    const addBtn = actions.createEl("button", {
      text: "+ Add task",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewTaskModal(project.id);
    });

    if (tasks.length === 0) {
      card.createEl("p", {
        text: "No tasks yet. Click + Add task or add Markdown checkboxes in the project note.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createDiv({
      cls: "project-forge-item-list",
      attr: { role: "list" },
    });
    for (const task of tasks) {
      const row = list.createDiv({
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
        void this.plugin.taskService.toggleTaskCompletion(project.id, task.id);
      });

      const content = left.createDiv({ cls: "project-forge-item-content" });
      content.createDiv({ text: task.title, cls: "project-forge-item-title" });

      const meta = content.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({
        text: task.category ?? "task",
        cls: `project-forge-pill project-forge-task-cat-${sanitizeCssToken(task.category ?? "task")}`,
      });
      meta.createSpan({
        text: task.status,
        cls: `project-forge-pill project-forge-status-${sanitizeCssToken(task.status)}`,
      });
      meta.createSpan({
        text: task.priority,
        cls: `project-forge-pill project-forge-priority-${sanitizeCssToken(task.priority)}`,
      });
      if (task.dueDate) {
        const overdue = isTaskOverdue(task);
        meta.createSpan({
          text: overdue ? `Overdue: ${task.dueDate}` : `Due: ${task.dueDate}`,
          cls: overdue
            ? "project-forge-pill project-forge-overdue"
            : "project-forge-badge",
        });
      }
      if (task.owner) {
        meta.createSpan({ text: task.owner, cls: "project-forge-badge" });
      }
      for (const note of task.relatedNotes) {
        const noteBtn = meta.createEl("button", {
          text: `[[${note}]]`,
          cls: "project-forge-link-btn",
          attr: { type: "button" },
        });
        noteBtn.addEventListener("click", () => {
          void this.plugin.taskService.openLinkedNote(project.id, note);
        });
      }

      const rowActions = row.createDiv({ cls: "project-forge-item-actions" });
      const editBtn = rowActions.createEl("button", {
        text: "Edit",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditTaskModal(task);
      });

      const delBtn = rowActions.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.taskService.deleteTask(project.id, task.id);
      });
    }
  }

  private renderMilestonesSection(
    container: HTMLElement,
    project: ProjectRecord,
    milestones: readonly MilestoneRecord[],
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const header = card.createDiv({ cls: "project-forge-progress-header" });
    header.createEl("h3", {
      text: `Milestones (${milestones.length})`,
      cls: "project-forge-section-title",
    });

    const actions = header.createDiv({
      cls: "project-forge-dashboard-actions",
    });
    const fullViewBtn = actions.createEl("button", {
      text: "Full milestone list",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    fullViewBtn.addEventListener("click", () => {
      void this.plugin.openMilestoneListView(project.id);
    });

    const addBtn = actions.createEl("button", {
      text: "+ Add milestone",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewMilestoneModal(project.id);
    });

    if (milestones.length === 0) {
      card.createEl("p", {
        text: "No milestones yet. Click + Add milestone or add items under ## Milestones.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createDiv({
      cls: "project-forge-item-list",
      attr: { role: "list" },
    });
    for (const ms of milestones) {
      const row = list.createDiv({
        cls: `project-forge-item-row${ms.status === "achieved" ? " is-completed" : ""}`,
        attr: { role: "listitem" },
      });

      const left = row.createDiv({ cls: "project-forge-item-main" });
      const toggleBtn = left.createEl("button", {
        cls: "project-forge-checkbox-btn",
        attr: {
          type: "button",
          "aria-label":
            ms.status === "achieved"
              ? `Reopen milestone "${ms.title}"`
              : `Mark milestone "${ms.title}" achieved`,
        },
      });
      setIcon(toggleBtn, ms.status === "achieved" ? "check-circle-2" : "flag");
      toggleBtn.addEventListener("click", () => {
        const nextStatus = ms.status === "achieved" ? "planned" : "achieved";
        void this.plugin.milestoneService.setMilestoneStatus(
          project.id,
          ms.id,
          nextStatus,
        );
      });

      const content = left.createDiv({ cls: "project-forge-item-content" });
      content.createDiv({ text: ms.title, cls: "project-forge-item-title" });

      const meta = content.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({
        text: ms.status,
        cls: `project-forge-pill project-forge-status-${sanitizeCssToken(ms.status)}`,
      });
      if (ms.plannedDate) {
        meta.createSpan({
          text: `Planned: ${ms.plannedDate}`,
          cls: "project-forge-badge",
        });
      }
      if (ms.actualDate) {
        meta.createSpan({
          text: `Actual: ${ms.actualDate}`,
          cls: "project-forge-badge",
        });
      }
      for (const deliv of ms.deliverables) {
        meta.createSpan({
          text: deliv,
          cls: "project-forge-badge",
        });
      }

      const rowActions = row.createDiv({ cls: "project-forge-item-actions" });
      const editBtn = rowActions.createEl("button", {
        text: "Edit",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditMilestoneModal(ms);
      });

      const delBtn = rowActions.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.milestoneService.deleteMilestone(project.id, ms.id);
      });
    }
  }

  private renderDescriptionCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Description",
      cls: "project-forge-section-title",
    });
    card.createEl("p", {
      text:
        project.description.length > 0
          ? project.description
          : "No description provided yet. Click Edit project to add one.",
      cls:
        project.description.length > 0
          ? "project-forge-body"
          : "project-forge-hint",
    });
  }

  private renderMetadataCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Project metadata",
      cls: "project-forge-section-title",
    });

    const list = card.createEl("dl", { cls: "project-forge-meta-grid" });
    this.addMetaRow(list, "Category", project.category || "Uncategorized");
    this.addMetaRow(list, "Owner", project.owner || "Unassigned");
    this.addMetaRow(list, "Start date", project.startDate ?? "Not set");
    this.addMetaRow(list, "End date", project.endDate ?? "Not set");
    this.addMetaRow(list, "Markdown file", project.filePath);
    this.addMetaRow(
      list,
      "Tags",
      project.tags.length > 0
        ? project.tags.map((t) => `#${t}`).join(" ")
        : "None",
    );
  }

  private renderRelatedNotesCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: `Related notes (${project.relatedNotePaths.length})`,
      cls: "project-forge-section-title",
    });

    if (project.relatedNotePaths.length === 0) {
      card.createEl("p", {
        text: "Link notes with [[wikilinks]] inside this project note or link back to it from other notes to see them here.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createEl("ul", { cls: "project-forge-related-list" });
    for (const notePath of project.relatedNotePaths) {
      const li = list.createEl("li");
      const btn = li.createEl("button", {
        text: notePath.replace(/\.md$/i, ""),
        cls: "project-forge-link-btn",
        attr: { type: "button", title: `Open ${notePath}` },
      });
      btn.addEventListener("click", () => {
        void this.plugin.projectService.openProjectNote(notePath);
      });
    }
  }

  private renderGalleryCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const allItems = this.plugin.knowledgeService.getUnifiedGallery(project.id);
    const filtered = allItems.filter((item) => {
      if (
        this.galleryKindFilter !== "all" &&
        item.kind !== this.galleryKindFilter
      ) {
        return false;
      }
      if (
        this.gallerySourceFilter !== "all" &&
        !item.sources.some((s) => s.kind === this.gallerySourceFilter)
      ) {
        return false;
      }
      return true;
    });

    const card = container.createDiv({
      cls: "project-forge-card project-forge-gallery-card",
    });

    const headerRow = card.createDiv({ cls: "project-forge-section-header" });
    headerRow.createEl("h3", {
      text: `Gallery (${allItems.length})`,
      cls: "project-forge-section-title",
    });

    const headerActions = headerRow.createDiv({
      cls: "project-forge-inline-row",
    });
    const addBtn = headerActions.createEl("button", {
      text: "+ Add figure / document",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openAddGalleryItemModal(project.id, () => this.render());
    });

    if (allItems.length > 0) {
      const filterBar = card.createDiv({
        cls: "project-forge-gallery-filters",
      });

      const kindSelect = filterBar.createEl("select", {
        cls: "dropdown",
        attr: { "aria-label": "Filter gallery by file type" },
      });
      kindSelect.createEl("option", { value: "all", text: "All types" });
      kindSelect.createEl("option", { value: "image", text: "Figures" });
      kindSelect.createEl("option", { value: "document", text: "Documents" });
      kindSelect.value = this.galleryKindFilter;
      kindSelect.addEventListener("change", () => {
        this.galleryKindFilter = kindSelect.value as "all" | GalleryItemKind;
        this.render();
      });

      const sourceSelect = filterBar.createEl("select", {
        cls: "dropdown",
        attr: { "aria-label": "Filter gallery by source" },
      });
      sourceSelect.createEl("option", { value: "all", text: "All sources" });
      sourceSelect.createEl("option", { value: "gallery", text: "Gallery" });
      sourceSelect.createEl("option", {
        value: "decision",
        text: "Decisions",
      });
      sourceSelect.createEl("option", { value: "lab", text: "Lab Tests" });
      sourceSelect.value = this.gallerySourceFilter;
      sourceSelect.addEventListener("change", () => {
        this.gallerySourceFilter = sourceSelect.value as
          | "all"
          | GallerySourceKind;
        this.render();
      });
    }

    if (allItems.length === 0) {
      card.createEl("p", {
        text: "No figures or documents yet. Link or upload images and documents here — attachments from Decisions and Lab Tests also appear automatically.",
        cls: "project-forge-hint",
      });
      return;
    }

    if (filtered.length === 0) {
      card.createEl("p", {
        text: "No gallery items match the active filters.",
        cls: "project-forge-hint",
      });
      return;
    }

    const grid = card.createDiv({ cls: "project-forge-gallery-grid" });
    for (const item of filtered) {
      this.renderGalleryTile(grid, project, item);
    }
  }

  private renderGalleryTile(
    grid: HTMLElement,
    project: ProjectRecord,
    item: UnifiedGalleryItem,
  ): void {
    const tile = grid.createDiv({ cls: "project-forge-gallery-tile" });
    const vaultFile = this.app.vault.getAbstractFileByPath(item.filePath);

    const preview = tile.createDiv({
      cls: `project-forge-gallery-preview is-${item.kind}`,
      attr: {
        role: "button",
        tabindex: "0",
        title:
          item.kind === "image"
            ? `Preview ${item.fileName}`
            : `Open ${item.fileName}`,
      },
    });

    if (item.kind === "image" && vaultFile instanceof TFile) {
      const src = this.app.vault.getResourcePath(vaultFile);
      preview.createEl("img", {
        cls: "project-forge-gallery-thumb",
        attr: {
          src,
          alt: item.caption || item.fileName,
          loading: "lazy",
        },
      });
    } else {
      const iconWrap = preview.createDiv({
        cls: "project-forge-gallery-doc-icon",
      });
      setIcon(iconWrap, item.kind === "image" ? "image" : "file-text");
      preview.createSpan({
        text: item.extensionLabel,
        cls: "project-forge-gallery-ext-badge",
      });
    }

    const openPreview = () => {
      if (item.kind === "image") {
        new GalleryLightboxModal(this.app, this.plugin, project.id, item).open();
      } else {
        void this.plugin.knowledgeService.openNote(
          item.filePath,
          project.id,
          true,
        );
      }
    };

    preview.addEventListener("click", openPreview);
    preview.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" || evt.key === " ") {
        evt.preventDefault();
        openPreview();
      }
    });

    const body = tile.createDiv({ cls: "project-forge-gallery-tile-body" });
    const titleBtn = body.createEl("button", {
      text: item.caption || item.fileName,
      cls: "project-forge-link-btn project-forge-gallery-tile-title",
      attr: { type: "button", title: item.filePath },
    });
    titleBtn.addEventListener("click", () => {
      void this.plugin.knowledgeService.openNote(
        item.filePath,
        project.id,
        true,
      );
    });

    if (item.caption && item.caption !== item.fileName) {
      body.createDiv({
        text: item.fileName,
        cls: "project-forge-gallery-tile-sub",
      });
    }

    const footer = body.createDiv({ cls: "project-forge-gallery-tile-footer" });
    const badges = footer.createDiv({ cls: "project-forge-badge-group" });
    for (const src of item.sources) {
      const badge = badges.createSpan({
        text: src.label,
        cls: `project-forge-badge project-forge-gallery-source-${src.kind}`,
        attr: { title: src.label },
      });
      if (src.kind === "decision") {
        badge.addClass("is-clickable");
        badge.addEventListener("click", () => {
          void this.plugin.openKnowledgeView(project.id, "decisions");
        });
      } else if (src.kind === "lab") {
        badge.addClass("is-clickable");
        badge.addEventListener("click", () => {
          void this.plugin.openKnowledgeView(project.id, "lab-tests");
        });
      }
    }

    if (item.galleryId) {
      const galleryId = item.galleryId;
      const removeBtn = footer.createEl("button", {
        text: "×",
        cls: "project-forge-chip-remove",
        attr: {
          type: "button",
          title: "Remove from gallery",
          "aria-label": `Remove ${item.fileName} from gallery`,
        },
      });
      removeBtn.addEventListener("click", () => {
        runSafeAsync(async () => {
          const ok = await confirmAction(this.app, {
            title: "Remove from gallery?",
            message: `Unlink "${item.fileName}" from ## Gallery? The file in your vault will not be deleted.`,
            confirmLabel: "Remove",
            danger: true,
          });
          if (!ok) return;
          await this.plugin.knowledgeService.removeGalleryItem(
            project.id,
            galleryId,
          );
          new Notice(`Removed "${item.fileName}" from gallery.`);
          this.render();
        }, "Failed to remove gallery item.");
      });
    }
  }

  private renderExternalLinksCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const links = this.plugin.externalLinkService.getLinksForProject(
      project.id,
    );
    const card = container.createDiv({ cls: "project-forge-card" });

    const headerRow = card.createDiv({ cls: "project-forge-section-header" });
    headerRow.createEl("h3", {
      text: `External links (${links.length})`,
      cls: "project-forge-section-title",
    });

    const btnGroup = headerRow.createDiv({ cls: "project-forge-inline-row" });
    const addBtn = btnGroup.createEl("button", {
      text: "+ Add link",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewExternalLinkModal(project.id);
    });

    const manageBtn = btnGroup.createEl("button", {
      text: "Manage",
      attr: { type: "button" },
    });
    manageBtn.addEventListener("click", () => {
      void this.plugin.openIntegrationsView(project.id, "links");
    });

    if (links.length === 0) {
      card.createEl("p", {
        text: "No external links yet. Add URLs, cloud folders, external documents, or repository references under ## External Links.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createEl("ul", {
      cls: "project-forge-dashboard-ext-links",
    });
    for (const link of links) {
      const li = list.createEl("li", {
        cls: "project-forge-dashboard-ext-link-item",
      });
      const safeHref = safeExternalHref(link.url);
      if (safeHref) {
        li.createEl("a", {
          text: link.label,
          cls: "project-forge-external-anchor",
          attr: {
            href: safeHref,
            target: "_blank",
            rel: "noopener noreferrer",
            title: safeHref,
          },
        });
      } else {
        li.createSpan({
          text: link.label,
          cls: "project-forge-muted",
        });
      }
      const badges = li.createDiv({ cls: "project-forge-badge-group" });
      badges.createSpan({ text: link.kind, cls: "project-forge-badge" });
      if (link.provider !== "generic") {
        badges.createSpan({ text: link.provider, cls: "project-forge-badge" });
      }
    }
  }

  private renderCustomPropertiesCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const entries = Object.entries(project.customProperties);
    if (entries.length === 0) {
      return;
    }

    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Preserved custom YAML properties",
      cls: "project-forge-section-title",
    });

    const list = card.createEl("dl", { cls: "project-forge-meta-grid" });
    for (const [key, value] of entries) {
      const formatted =
        typeof value === "string"
          ? value
          : Array.isArray(value)
            ? value.map(String).join(", ")
            : JSON.stringify(value);
      this.addMetaRow(list, key, formatted);
    }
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

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
