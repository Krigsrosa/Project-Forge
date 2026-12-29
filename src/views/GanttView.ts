import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import {
  clampZoom,
  computeDraggedDates,
  computeGanttLayout,
  computeResizedDates,
  type GanttGroupBy,
  type GanttLayout,
  type GanttMilestoneRow,
  type GanttResizeEdge,
  type GanttScale,
  type GanttTaskRow,
} from "../core/GanttEngine";
import { computeCascadeSchedule } from "../core/SchedulingEngine";
import type ProjectForgePlugin from "../main";
import { confirmAction } from "./ConfirmModal";
import type { ProjectRecord } from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export const PROJECT_GANTT_VIEW_TYPE = "project-forge-gantt";
export const PROJECT_GANTT_ICON = "gantt-chart";

const SVG_NS = "http://www.w3.org/2000/svg";
const DRAG_THRESHOLD_PX = 4;

export interface GanttViewState extends Record<string, unknown> {
  projectId?: string;
  scale?: GanttScale;
  groupBy?: GanttGroupBy;
  zoom?: number;
  highlightCriticalPath?: boolean;
  showBaselines?: boolean;
}

/**
 * Interactive Gantt Chart view built on native Obsidian DOM + SVG overlay.
 * Supports daily/weekly/monthly scales, zoom, grouping, today indicator,
 * dependency arrows with conflict highlighting, Critical Path highlighting,
 * baseline comparison bars, pointer drag-to-reschedule, edge resize, inline
 * progress updates, and linked-note navigation.
 */
export class GanttView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];
  private activeDragCleanup: (() => void) | null = null;

  private selectedProjectId: string | null = null;
  private scale: GanttScale = "week";
  private zoom = 1;
  private groupBy: GanttGroupBy = "none";
  private highlightCriticalPath = false;
  private showBaselines = true;

  private timelineScrollEl: HTMLElement | null = null;
  private tooltipEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_GANTT_VIEW_TYPE;
  }

  getDisplayText(): string {
    const project = this.getActiveProject();
    return project ? `Gantt: ${project.name}` : "Project Forge Gantt";
  }

  getIcon(): string {
    return PROJECT_GANTT_ICON;
  }

  getState(): GanttViewState {
    return {
      projectId: this.selectedProjectId ?? undefined,
      scale: this.scale,
      groupBy: this.groupBy,
      zoom: this.zoom,
      highlightCriticalPath: this.highlightCriticalPath,
      showBaselines: this.showBaselines,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as GanttViewState;
      if (typeof s.projectId === "string") {
        this.selectedProjectId = s.projectId;
      }
      if (s.scale === "day" || s.scale === "week" || s.scale === "month") {
        this.scale = s.scale;
      }
      if (
        s.groupBy === "none" ||
        s.groupBy === "status" ||
        s.groupBy === "priority" ||
        s.groupBy === "owner"
      ) {
        this.groupBy = s.groupBy;
      }
      if (typeof s.zoom === "number") {
        this.zoom = clampZoom(s.zoom);
      }
      if (typeof s.highlightCriticalPath === "boolean") {
        this.highlightCriticalPath = s.highlightCriticalPath;
      }
      if (typeof s.showBaselines === "boolean") {
        this.showBaselines = s.showBaselines;
      }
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
    this.cleanupActiveDrag();
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    this.render();
  }

  private cleanupActiveDrag(): void {
    if (this.activeDragCleanup) {
      this.activeDragCleanup();
      this.activeDragCleanup = null;
    }
  }

  private getActiveProject(): ProjectRecord | null {
    if (this.selectedProjectId) {
      const match = this.plugin.projectService.getProjectById(
        this.selectedProjectId,
      );
      if (match) return match;
    }
    return this.plugin.projectService.getProjects()[0] ?? null;
  }

  private render(): void {
    this.cleanupActiveDrag();
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-gantt-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Interactive Gantt Chart");

    const allProjects = this.plugin.projectService.getProjects();
    const project = this.getActiveProject();

    this.renderToolbar(container, allProjects, project);

    if (!project) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("h3", {
        text: "No projects available",
        cls: "project-forge-section-title",
      });
      empty.createEl("p", {
        text: "Create a project with tasks and dates to visualize its Gantt timeline.",
        cls: "project-forge-body",
      });
      return;
    }

    this.selectedProjectId = project.id;
    const tasks = this.plugin.taskService.getTasksForProject(project.id);
    const milestones = this.plugin.milestoneService.getMilestonesForProject(
      project.id,
    );

    const layout = computeGanttLayout(project, tasks, milestones, {
      scale: this.scale,
      zoom: this.zoom,
      groupBy: this.groupBy,
    });

    this.renderStatusStrip(container, project, layout);
    this.renderChart(container, project, layout);
    this.renderUnscheduledPanel(container, project, layout);

    this.tooltipEl = container.createDiv({
      cls: "project-forge-gantt-tooltip is-hidden",
      attr: { role: "status", "aria-live": "polite" },
    });
  }

  private renderToolbar(
    container: HTMLElement,
    allProjects: readonly ProjectRecord[],
    activeProject: ProjectRecord | null,
  ): void {
    const toolbar = container.createDiv({ cls: "project-forge-gantt-toolbar" });

    // Left controls: project selector + scale switcher + zoom
    const leftGroup = toolbar.createDiv({
      cls: "project-forge-gantt-toolbar-group",
    });

    const projectSelect = leftGroup.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Select project for Gantt chart" },
    });
    if (allProjects.length === 0) {
      projectSelect.createEl("option", { value: "", text: "No projects" });
      projectSelect.disabled = true;
    } else {
      for (const item of allProjects) {
        projectSelect.createEl("option", { value: item.id, text: item.name });
      }
      projectSelect.value = activeProject?.id ?? allProjects[0]!.id;
      projectSelect.addEventListener("change", () => {
        this.selectedProjectId = projectSelect.value;
        this.render();
      });
    }

    const scaleGroup = leftGroup.createDiv({
      cls: "project-forge-segmented",
      attr: { role: "group", "aria-label": "Timeline scale" },
    });
    const scales: Array<{ value: GanttScale; label: string }> = [
      { value: "day", label: "Day" },
      { value: "week", label: "Week" },
      { value: "month", label: "Month" },
    ];
    for (const s of scales) {
      const btn = scaleGroup.createEl("button", {
        text: s.label,
        cls: this.scale === s.value ? "is-active" : "",
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        if (this.scale !== s.value) {
          this.scale = s.value;
          this.render();
        }
      });
    }

    const zoomGroup = leftGroup.createDiv({
      cls: "project-forge-segmented",
      attr: { role: "group", "aria-label": "Zoom controls" },
    });
    const zoomOutBtn = zoomGroup.createEl("button", {
      text: "−",
      attr: { type: "button", "aria-label": "Zoom out", title: "Zoom out" },
    });
    zoomOutBtn.addEventListener("click", () => {
      this.zoom = clampZoom(this.zoom - 0.25);
      this.render();
    });

    const zoomResetBtn = zoomGroup.createEl("button", {
      text: `${Math.round(this.zoom * 100)}%`,
      attr: { type: "button", title: "Reset zoom to 100%" },
    });
    zoomResetBtn.addEventListener("click", () => {
      this.zoom = 1;
      this.render();
    });

    const zoomInBtn = zoomGroup.createEl("button", {
      text: "+",
      attr: { type: "button", "aria-label": "Zoom in", title: "Zoom in" },
    });
    zoomInBtn.addEventListener("click", () => {
      this.zoom = clampZoom(this.zoom + 0.25);
      this.render();
    });

    // Right controls: grouping, today jump, critical path, create actions
    const rightGroup = toolbar.createDiv({
      cls: "project-forge-gantt-toolbar-group",
    });

    const groupSelect = rightGroup.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Group tasks on Gantt chart" },
    });
    const groupOpts: Array<{ value: GanttGroupBy; label: string }> = [
      { value: "none", label: "Group: None" },
      { value: "status", label: "Group: Status" },
      { value: "priority", label: "Group: Priority" },
      { value: "owner", label: "Group: Owner" },
    ];
    for (const opt of groupOpts) {
      groupSelect.createEl("option", { value: opt.value, text: opt.label });
    }
    groupSelect.value = this.groupBy;
    groupSelect.addEventListener("change", () => {
      this.groupBy = groupSelect.value as GanttGroupBy;
      this.render();
    });

    const todayBtn = rightGroup.createEl("button", {
      text: "Today",
      attr: { type: "button", title: "Scroll timeline to today" },
    });
    todayBtn.addEventListener("click", () => {
      this.scrollToToday();
    });

    const cpBtn = rightGroup.createEl("button", {
      text: "Critical path",
      cls: this.highlightCriticalPath ? "mod-cta" : "",
      attr: {
        type: "button",
        "aria-pressed": String(this.highlightCriticalPath),
        title: "Highlight zero-slack critical path tasks",
      },
    });
    cpBtn.addEventListener("click", () => {
      this.highlightCriticalPath = !this.highlightCriticalPath;
      this.render();
    });

    const blBtn = rightGroup.createEl("button", {
      text: "Baselines",
      cls: this.showBaselines ? "mod-cta" : "",
      attr: {
        type: "button",
        "aria-pressed": String(this.showBaselines),
        title: "Toggle schedule baseline comparison bars",
      },
    });
    blBtn.addEventListener("click", () => {
      this.showBaselines = !this.showBaselines;
      this.render();
    });

    if (activeProject) {
      const captureBlBtn = rightGroup.createEl("button", {
        text: "Set baseline",
        attr: {
          type: "button",
          title: "Snapshot current task dates as the schedule baseline",
        },
      });
      captureBlBtn.addEventListener("click", () => {
        void this.plugin.advancedPmService
          .captureProjectBaseline(activeProject.id)
          .then((count) => {
            if (count === 0) {
              new Notice("No dated tasks found to baseline.");
            } else {
              new Notice(`Captured schedule baseline for ${count} task(s).`);
            }
          });
      });

      const addTaskBtn = rightGroup.createEl("button", {
        text: "+ Task",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      addTaskBtn.addEventListener("click", () => {
        this.plugin.openNewTaskModal(activeProject.id);
      });

      const addMsBtn = rightGroup.createEl("button", {
        text: "+ Milestone",
        attr: { type: "button" },
      });
      addMsBtn.addEventListener("click", () => {
        this.plugin.openNewMilestoneModal(activeProject.id);
      });
    }
  }

  private renderStatusStrip(
    container: HTMLElement,
    project: ProjectRecord,
    layout: GanttLayout,
  ): void {
    const strip = container.createDiv({ cls: "project-forge-gantt-meta" });

    strip.createSpan({
      text:
        project.startDate || project.endDate
          ? `Project span: ${project.startDate ?? "—"} → ${project.endDate ?? "—"}`
          : "Project dates not set",
      cls: "project-forge-badge",
    });

    const conflictCount = layout.dependencies.filter(
      (d) => d.isConflict,
    ).length;
    if (conflictCount > 0) {
      strip.createSpan({
        text: `${conflictCount} dependency conflict${conflictCount === 1 ? "" : "s"}`,
        cls: "project-forge-pill project-forge-overdue",
      });
    }

    if (layout.criticalPath.hasCycle) {
      strip.createSpan({
        text: "Cycle detected in task dependencies",
        cls: "project-forge-pill project-forge-overdue",
      });
    } else if (
      this.highlightCriticalPath &&
      layout.criticalPath.projectDurationDays > 0
    ) {
      strip.createSpan({
        text: `Critical path: ${layout.criticalPath.criticalTaskIds.size} task(s) · ${layout.criticalPath.projectDurationDays}d`,
        cls: "project-forge-pill project-forge-status-active",
      });
    }

    strip.createSpan({
      text: "Tip: Drag bars to reschedule · Drag edges to resize · Click to edit",
      cls: "project-forge-hint-inline",
    });
  }

  private renderChart(
    container: HTMLElement,
    project: ProjectRecord,
    layout: GanttLayout,
  ): void {
    const shell = container.createDiv({ cls: "project-forge-gantt-shell" });

    // Left sticky task label column
    const sidebar = shell.createDiv({ cls: "project-forge-gantt-sidebar" });
    const sidebarHeader = sidebar.createDiv({
      cls: "project-forge-gantt-header-cell",
    });
    sidebarHeader.createSpan({ text: "Task / Milestone" });
    sidebarHeader.createSpan({
      text: "Progress",
      cls: "project-forge-meta-label",
    });

    if (layout.projectSpan) {
      const projRow = sidebar.createDiv({
        cls: "project-forge-gantt-sidebar-row project-forge-gantt-project-row",
      });
      const projBtn = projRow.createEl("button", {
        text: project.name,
        cls: "project-forge-link-btn project-forge-gantt-row-label",
        attr: { type: "button", title: "Open project dashboard" },
      });
      projBtn.addEventListener("click", () => {
        void this.plugin.openProjectDashboard(project.id);
      });
    }

    for (const row of layout.rows) {
      if (row.kind === "group") {
        const grp = sidebar.createDiv({
          cls: "project-forge-gantt-sidebar-group",
        });
        grp.style.height = `${row.height}px`;
        grp.createSpan({ text: row.label });
        grp.createSpan({ text: String(row.count), cls: "project-forge-badge" });
      } else if (row.kind === "task") {
        this.renderSidebarTaskRow(sidebar, project, row);
      } else {
        this.renderSidebarMilestoneRow(sidebar, row);
      }
    }

    // Right horizontally scrollable timeline
    const timelineWrap = shell.createDiv({
      cls: "project-forge-gantt-timeline-scroll",
    });
    this.timelineScrollEl = timelineWrap;

    const timelineInner = timelineWrap.createDiv({
      cls: "project-forge-gantt-timeline-inner",
    });
    timelineInner.style.width = `${layout.timelineWidth}px`;

    // Scale header
    const scaleHeader = timelineInner.createDiv({
      cls: "project-forge-gantt-scale-header",
    });
    for (const tick of layout.ticks) {
      const tickEl = scaleHeader.createDiv({
        cls: `project-forge-gantt-tick${tick.isWeekend ? " is-weekend" : ""}`,
      });
      tickEl.style.left = `${tick.x}px`;
      tickEl.style.width = `${tick.width}px`;
      if (tick.subLabel) {
        tickEl.createSpan({
          text: tick.subLabel,
          cls: "project-forge-gantt-tick-sub",
        });
      }
      tickEl.createSpan({
        text: tick.label,
        cls: "project-forge-gantt-tick-main",
      });
    }

    // Project span bar row
    if (layout.projectSpan) {
      const projTrack = timelineInner.createDiv({
        cls: "project-forge-gantt-project-track",
      });
      const spanBar = projTrack.createDiv({
        cls: "project-forge-gantt-project-bar",
        attr: {
          title: `${project.name}: ${layout.projectSpan.startDate} → ${layout.projectSpan.endDate}`,
        },
      });
      spanBar.style.left = `${layout.projectSpan.x}px`;
      spanBar.style.width = `${layout.projectSpan.width}px`;
    }

    // Main rows canvas
    const canvas = timelineInner.createDiv({
      cls: "project-forge-gantt-canvas",
    });
    canvas.style.height = `${layout.totalHeight}px`;

    // Background vertical grid lines
    for (const tick of layout.ticks) {
      const col = canvas.createDiv({
        cls: `project-forge-gantt-grid-col${tick.isWeekend ? " is-weekend" : ""}`,
      });
      col.style.left = `${tick.x}px`;
      col.style.width = `${tick.width}px`;
    }

    // Row horizontal bands
    for (const row of layout.rows) {
      const band = canvas.createDiv({
        cls:
          row.kind === "group"
            ? "project-forge-gantt-band is-group"
            : "project-forge-gantt-band",
      });
      band.style.top = `${row.y}px`;
      band.style.height = `${row.height}px`;
    }

    // Today indicator vertical line
    if (layout.todayX !== null) {
      const todayLine = canvas.createDiv({
        cls: "project-forge-gantt-today-line",
        attr: {
          title: `Today (${layout.todayIso})`,
          "data-today-x": String(layout.todayX),
        },
      });
      todayLine.style.left = `${layout.todayX}px`;
    }

    // SVG overlay for dependency connectors
    if (layout.dependencies.length > 0 && typeof document !== "undefined") {
      this.renderDependenciesSvg(canvas, layout);
    }

    // Task bars & milestone diamonds
    for (const row of layout.rows) {
      if (row.kind === "task") {
        if (
          this.showBaselines &&
          row.baselineX !== null &&
          row.baselineWidth !== null
        ) {
          const varianceLabel =
            row.baselineVarianceDays === null
              ? ""
              : row.baselineVarianceDays === 0
                ? " (on baseline)"
                : row.baselineVarianceDays > 0
                  ? ` (+${row.baselineVarianceDays}d slipped)`
                  : ` (${row.baselineVarianceDays}d ahead)`;
          const ghost = canvas.createDiv({
            cls: `project-forge-gantt-baseline-bar${row.baselineVarianceDays !== null && row.baselineVarianceDays > 0 ? " is-slipped" : ""}`,
            attr: {
              title: `Baseline: ${row.baselineStartDate ?? ""} → ${row.baselineEndDate ?? ""}${varianceLabel}`,
            },
          });
          ghost.style.left = `${row.baselineX}px`;
          ghost.style.top = `${row.y + row.height - 8}px`;
          ghost.style.width = `${row.baselineWidth}px`;
        }
        this.renderTaskBar(canvas, project, row, layout.pxPerDay);
      } else if (row.kind === "milestone") {
        this.renderMilestoneMarker(canvas, row);
      }
    }
  }

  private renderSidebarTaskRow(
    sidebar: HTMLElement,
    project: ProjectRecord,
    row: GanttTaskRow,
  ): void {
    const item = sidebar.createDiv({
      cls: `project-forge-gantt-sidebar-row${row.task.status === "done" ? " is-completed" : ""}`,
    });
    item.style.height = `${row.height}px`;

    const left = item.createDiv({ cls: "project-forge-gantt-sidebar-main" });
    const titleBtn = left.createEl("button", {
      text: row.task.title,
      cls: "project-forge-link-btn project-forge-gantt-row-label",
      attr: {
        type: "button",
        title: `${row.task.title} (${row.startDate} → ${row.endDate})`,
      },
    });
    titleBtn.addEventListener("click", () => {
      this.plugin.openEditTaskModal(row.task);
    });

    if (row.task.relatedNotes.length > 0) {
      const firstNote = row.task.relatedNotes[0]!;
      const noteBtn = left.createEl("button", {
        cls: "project-forge-icon-btn project-forge-gantt-note-btn",
        attr: {
          type: "button",
          title: `Open linked note [[${firstNote}]]`,
          "aria-label": `Open linked note ${firstNote}`,
        },
      });
      setIcon(noteBtn, "file-text");
      noteBtn.addEventListener("click", () => {
        void this.plugin.taskService.openLinkedNote(project.id, firstNote);
      });
    }

    // Inline quick progress update
    const progressBtn = item.createEl("button", {
      text: `${row.task.progress}%`,
      cls: "project-forge-gantt-progress-chip",
      attr: {
        type: "button",
        title: "Click to step progress (+25%)",
        "aria-label": `Task progress ${row.task.progress}%, click to increment`,
      },
    });
    progressBtn.addEventListener("click", () => {
      const nextProgress =
        row.task.progress >= 100
          ? 0
          : Math.min(100, Math.ceil((row.task.progress + 1) / 25) * 25);
      const nextStatus =
        nextProgress === 100
          ? "done"
          : nextProgress > 0
            ? "in-progress"
            : "todo";
      void this.plugin.taskService.updateTask(project.id, row.task.id, {
        progress: nextProgress,
        status: nextStatus,
      });
    });
  }

  private renderSidebarMilestoneRow(
    sidebar: HTMLElement,
    row: GanttMilestoneRow,
  ): void {
    const item = sidebar.createDiv({
      cls: `project-forge-gantt-sidebar-row${row.milestone.status === "achieved" ? " is-completed" : ""}`,
    });
    item.style.height = `${row.height}px`;

    const left = item.createDiv({ cls: "project-forge-gantt-sidebar-main" });
    const titleBtn = left.createEl("button", {
      text: `◆ ${row.milestone.title}`,
      cls: "project-forge-link-btn project-forge-gantt-row-label",
      attr: { type: "button", title: `Milestone (${row.date})` },
    });
    titleBtn.addEventListener("click", () => {
      this.plugin.openEditMilestoneModal(row.milestone);
    });

    item.createSpan({
      text: row.milestone.status,
      cls: "project-forge-badge",
    });
  }

  private renderDependenciesSvg(
    canvas: HTMLElement,
    layout: GanttLayout,
  ): void {
    const doc = this.contentEl.doc ?? document;
    if (typeof doc.createElementNS !== "function") {
      return;
    }

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "project-forge-gantt-svg");
    svg.setAttribute("width", String(layout.timelineWidth));
    svg.setAttribute("height", String(layout.totalHeight));
    svg.setAttribute("aria-hidden", "true");

    const markerPrefix = `pf-gantt-${Math.random().toString(36).slice(2, 8)}`;
    const arrowId = `${markerPrefix}-arrow`;
    const conflictId = `${markerPrefix}-conflict`;
    const criticalId = `${markerPrefix}-critical`;

    const defs = doc.createElementNS(SVG_NS, "defs");
    defs.appendChild(createArrowMarker(arrowId, "var(--text-muted)"));
    defs.appendChild(createArrowMarker(conflictId, "var(--text-error)"));
    defs.appendChild(
      createArrowMarker(criticalId, "var(--interactive-accent)"),
    );
    svg.appendChild(defs);

    for (const edge of layout.dependencies) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", edge.svgPath);
      const isCritHighlight = this.highlightCriticalPath && edge.isCritical;
      const cls = edge.isConflict
        ? "project-forge-gantt-dep is-conflict"
        : isCritHighlight
          ? "project-forge-gantt-dep is-critical"
          : "project-forge-gantt-dep";
      path.setAttribute("class", cls);
      path.setAttribute(
        "marker-end",
        edge.isConflict
          ? `url(#${conflictId})`
          : isCritHighlight
            ? `url(#${criticalId})`
            : `url(#${arrowId})`,
      );
      svg.appendChild(path);
    }

    if (typeof canvas.appendChild === "function") {
      canvas.appendChild(svg);
    }
  }

  private renderTaskBar(
    canvas: HTMLElement,
    project: ProjectRecord,
    row: GanttTaskRow,
    pxPerDay: number,
  ): void {
    const classes = [
      "project-forge-gantt-bar",
      `is-status-${sanitizeCssToken(row.task.status)}`,
    ];
    if (this.highlightCriticalPath && row.isCritical) {
      classes.push("is-critical");
    }
    if (row.hasScheduleConflict) {
      classes.push("is-conflict");
    }

    const bar = canvas.createDiv({
      cls: classes.join(" "),
      attr: {
        role: "button",
        tabindex: "0",
        "aria-label": `${row.task.title}, ${row.startDate} to ${row.endDate}, ${row.task.progress}% complete`,
        title: `${row.task.title}\n${row.startDate} → ${row.endDate} (${row.durationDays}d) · ${row.task.progress}%`,
      },
    });
    bar.style.left = `${row.x}px`;
    bar.style.top = `${row.y + 6}px`;
    bar.style.width = `${row.width}px`;
    bar.style.height = `${row.height - 12}px`;

    // Progress overlay
    const progressEl = bar.createDiv({
      cls: "project-forge-gantt-bar-progress",
    });
    progressEl.style.width = `${Math.max(0, Math.min(100, row.task.progress))}%`;

    // Bar label
    bar.createSpan({
      text: row.task.title,
      cls: "project-forge-gantt-bar-label",
    });

    // Left & right resize handles
    const leftHandle = bar.createDiv({
      cls: "project-forge-gantt-handle is-left",
      attr: { title: "Drag to change start date" },
    });
    const rightHandle = bar.createDiv({
      cls: "project-forge-gantt-handle is-right",
      attr: { title: "Drag to change due date" },
    });

    // Keyboard activation
    bar.addEventListener("keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Enter" || evt.key === " ") {
        evt.preventDefault();
        this.plugin.openEditTaskModal(row.task);
      }
    });

    // Pointer interactions (drag bar or resize handle)
    leftHandle.addEventListener("pointerdown", (evt: PointerEvent) => {
      evt.stopPropagation();
      this.startPointerOperation(
        evt,
        bar,
        project,
        row,
        pxPerDay,
        "resize-start",
      );
    });

    rightHandle.addEventListener("pointerdown", (evt: PointerEvent) => {
      evt.stopPropagation();
      this.startPointerOperation(
        evt,
        bar,
        project,
        row,
        pxPerDay,
        "resize-end",
      );
    });

    bar.addEventListener("pointerdown", (evt: PointerEvent) => {
      if (evt.button !== 0) return;
      this.startPointerOperation(evt, bar, project, row, pxPerDay, "move");
    });
  }

  private startPointerOperation(
    startEvt: PointerEvent,
    barEl: HTMLElement,
    project: ProjectRecord,
    row: GanttTaskRow,
    pxPerDay: number,
    mode: "move" | "resize-start" | "resize-end",
  ): void {
    const win = this.contentEl.win ?? (typeof window !== "undefined" ? window : null);
    if (!win) return;
    this.cleanupActiveDrag();
    startEvt.preventDefault();

    const startClientX = startEvt.clientX;
    let moved = false;
    let lastDeltaDays = 0;

    const onPointerMove = (moveEvt: PointerEvent) => {
      const deltaPx = moveEvt.clientX - startClientX;
      if (!moved && Math.abs(deltaPx) >= DRAG_THRESHOLD_PX) {
        moved = true;
        barEl.addClass("is-dragging");
      }
      if (!moved) return;

      const deltaDays = Math.round(deltaPx / pxPerDay);
      lastDeltaDays = deltaDays;

      let previewDates: { startDate: string; dueDate: string };
      if (mode === "move") {
        previewDates = computeDraggedDates(
          row.startDate,
          row.endDate,
          deltaDays,
        );
        barEl.style.left = `${row.x + deltaDays * pxPerDay}px`;
      } else {
        const edge: GanttResizeEdge = mode === "resize-start" ? "start" : "end";
        previewDates = computeResizedDates(
          row.startDate,
          row.endDate,
          edge,
          deltaDays,
        );
        const clampedDaysDelta =
          mode === "resize-start"
            ? Math.min(deltaDays, row.durationDays - 1)
            : Math.max(deltaDays, -(row.durationDays - 1));
        if (mode === "resize-start") {
          barEl.style.left = `${row.x + clampedDaysDelta * pxPerDay}px`;
          barEl.style.width = `${Math.max(12, row.width - clampedDaysDelta * pxPerDay)}px`;
        } else {
          barEl.style.width = `${Math.max(12, row.width + clampedDaysDelta * pxPerDay)}px`;
        }
      }

      this.showTooltip(
        `${row.task.title}: ${previewDates.startDate} → ${previewDates.dueDate}`,
      );
    };

    const cleanup = () => {
      win.removeEventListener("pointermove", onPointerMove);
      win.removeEventListener("pointerup", onPointerUp);
      win.removeEventListener("pointercancel", onPointerCancel);
      barEl.removeClass("is-dragging");
      this.hideTooltip();
      this.activeDragCleanup = null;
    };

    const onPointerCancel = () => {
      cleanup();
      this.render();
    };

    const onPointerUp = () => {
      cleanup();
      if (!moved) {
        this.plugin.openEditTaskModal(row.task);
        return;
      }
      if (lastDeltaDays === 0) {
        this.render();
        return;
      }

      const nextDates =
        mode === "move"
          ? computeDraggedDates(row.startDate, row.endDate, lastDeltaDays)
          : computeResizedDates(
              row.startDate,
              row.endDate,
              mode === "resize-start" ? "start" : "end",
              lastDeltaDays,
            );

      void (async () => {
        try {
          await this.plugin.taskService.updateTask(project.id, row.task.id, {
            startDate: nextDates.startDate,
            dueDate: nextDates.dueDate,
          });

          // Feature B.7: Cascade auto-scheduling preview & confirmation
          const allTasks = this.plugin.taskService.getTasksByProject(project.id);
          const shifts = computeCascadeSchedule(
            allTasks,
            row.task.id,
            nextDates.startDate,
            nextDates.dueDate,
            {
              workingDays: this.plugin.settings.workingDays,
              holidays: this.plugin.settings.holidays,
            },
            true,
          );
          if (shifts.length > 0) {
            const previewList = shifts
              .slice(0, 5)
              .map((s) => `• ${s.title} (+${s.deltaDays}d → ${s.newDueDate})`)
              .join("\n");
            const apply = await confirmAction(this.app, {
              title: `Cascade schedule (${shifts.length} dependent task${shifts.length === 1 ? "" : "s"})?`,
              message: `Automatically shift impacted successor tasks?\n\n${previewList}${shifts.length > 5 ? `\n...and ${shifts.length - 5} more.` : ""}`,
              confirmLabel: "Shift successors",
            });
            if (apply) {
              for (const s of shifts) {
                await this.plugin.taskService.updateTask(project.id, s.taskId, {
                  startDate: s.newStartDate,
                  dueDate: s.newDueDate,
                });
              }
              new Notice(
                `Auto-scheduled ${shifts.length} dependent task${shifts.length === 1 ? "" : "s"}.`,
              );
            }
          }
        } catch (err) {
          new Notice(
            err instanceof Error ? err.message : "Failed to update task dates.",
          );
          this.render();
        }
      })();
    };

    this.activeDragCleanup = cleanup;
    win.addEventListener("pointermove", onPointerMove);
    win.addEventListener("pointerup", onPointerUp);
    win.addEventListener("pointercancel", onPointerCancel);
  }

  private renderMilestoneMarker(
    canvas: HTMLElement,
    row: GanttMilestoneRow,
  ): void {
    const marker = canvas.createEl("button", {
      cls: `project-forge-gantt-milestone is-status-${sanitizeCssToken(row.milestone.status)}`,
      attr: {
        type: "button",
        "aria-label": `Milestone ${row.milestone.title} on ${row.date}`,
        title: `Milestone: ${row.milestone.title}\nDate: ${row.date} · Status: ${row.milestone.status}`,
      },
    });
    marker.style.left = `${row.x}px`;
    marker.style.top = `${row.y + Math.round(row.height / 2)}px`;
    marker.addEventListener("click", () => {
      this.plugin.openEditMilestoneModal(row.milestone);
    });
  }

  private renderUnscheduledPanel(
    container: HTMLElement,
    project: ProjectRecord,
    layout: GanttLayout,
  ): void {
    if (
      layout.unscheduledTasks.length === 0 &&
      layout.unscheduledMilestones.length === 0
    ) {
      return;
    }

    const panel = container.createDiv({ cls: "project-forge-card" });
    panel.createEl("h3", {
      text: `Unscheduled items (${layout.unscheduledTasks.length + layout.unscheduledMilestones.length})`,
      cls: "project-forge-section-title",
    });

    const list = panel.createDiv({ cls: "project-forge-item-list" });
    const today = formatLocalDateToIso(new Date());

    for (const task of layout.unscheduledTasks) {
      const row = list.createDiv({ cls: "project-forge-item-row" });
      row.createSpan({ text: task.title, cls: "project-forge-item-title" });
      const actions = row.createDiv({ cls: "project-forge-item-actions" });

      const schedBtn = actions.createEl("button", {
        text: "Schedule today",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      schedBtn.addEventListener("click", () => {
        void this.plugin.taskService.updateTask(project.id, task.id, {
          startDate: today,
          dueDate: today,
        });
      });

      const editBtn = actions.createEl("button", {
        text: "Edit",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditTaskModal(task);
      });
    }

    for (const ms of layout.unscheduledMilestones) {
      const row = list.createDiv({ cls: "project-forge-item-row" });
      row.createSpan({
        text: `◆ ${ms.title}`,
        cls: "project-forge-item-title",
      });
      const actions = row.createDiv({ cls: "project-forge-item-actions" });
      const editBtn = actions.createEl("button", {
        text: "Set date",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditMilestoneModal(ms);
      });
    }
  }

  private scrollToToday(): void {
    const scrollEl = this.timelineScrollEl;
    if (!scrollEl || typeof scrollEl.querySelector !== "function") return;
    const todayEl = scrollEl.querySelector<HTMLElement>(
      ".project-forge-gantt-today-line",
    );
    if (!todayEl) return;
    const todayX = Number(todayEl.getAttribute("data-today-x") ?? "0");
    scrollEl.scrollLeft = Math.max(0, todayX - scrollEl.clientWidth / 2);
  }

  private showTooltip(text: string): void {
    if (!this.tooltipEl) return;
    this.tooltipEl.setText(text);
    this.tooltipEl.removeClass("is-hidden");
  }

  private hideTooltip(): void {
    if (!this.tooltipEl) return;
    this.tooltipEl.addClass("is-hidden");
  }
}

function createArrowMarker(id: string, fill: string): SVGMarkerElement {
  const marker = document.createElementNS(SVG_NS, "marker");
  marker.setAttribute("id", id);
  marker.setAttribute("viewBox", "0 0 10 10");
  marker.setAttribute("refX", "9");
  marker.setAttribute("refY", "5");
  marker.setAttribute("markerWidth", "6");
  marker.setAttribute("markerHeight", "6");
  marker.setAttribute("orient", "auto");

  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M 0 1 L 10 5 L 0 9 z");
  path.setAttribute("fill", fill);
  marker.appendChild(path);
  return marker;
}

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
