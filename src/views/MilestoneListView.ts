import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  MILESTONE_STATUSES,
  type MilestoneFilter,
  type MilestoneRecord,
} from "../models/types";
import { compareIsoDates } from "../utils/dates";

export const PROJECT_MILESTONES_VIEW_TYPE = "project-forge-milestones";
export const PROJECT_MILESTONES_ICON = "flag";

export interface MilestoneListViewState extends Record<string, unknown> {
  projectId?: string;
}

/**
 * Interactive Milestone List view tracking planned vs. actual dates, statuses,
 * deliverables, and associated notes across projects.
 */
export class MilestoneListView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private filter: MilestoneFilter = {
    search: "",
    projectId: "all",
    status: "all",
  };

  private listContainerEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_MILESTONES_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Project Forge Milestones";
  }

  getIcon(): string {
    return PROJECT_MILESTONES_ICON;
  }

  getState(): MilestoneListViewState {
    return {
      projectId: this.filter.projectId,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (
      typeof state === "object" &&
      state !== null &&
      "projectId" in state &&
      typeof (state as MilestoneListViewState).projectId === "string"
    ) {
      this.filter.projectId = (state as MilestoneListViewState).projectId;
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
    this.renderMilestones();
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
    this.renderMilestones();
  }

  private renderShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Forge Milestones");

    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_MILESTONES_ICON);

    const headingWrap = titleGroup.createDiv();
    const headingRow = headingWrap.createDiv({
      cls: "project-forge-explorer-title",
    });
    headingRow.createEl("h2", {
      text: "Milestones",
      cls: "project-forge-title",
    });
    this.countBadgeEl = headingRow.createSpan({
      cls: "project-forge-badge",
      text: "0",
    });
    headingWrap.createEl("p", {
      text: "Track planned vs. actual dates, deliverables, and linked notes.",
      cls: "project-forge-subtitle",
    });

    const newBtn = header.createEl("button", {
      text: "New milestone",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    newBtn.addEventListener("click", () => {
      const targetProjectId =
        this.filter.projectId && this.filter.projectId !== "all"
          ? this.filter.projectId
          : undefined;
      this.plugin.openNewMilestoneModal(targetProjectId);
    });

    const controls = container.createDiv({
      cls: "project-forge-card project-forge-controls-panel",
    });

    const searchInput = controls.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search milestones, deliverables, linked notes...",
        "aria-label": "Search milestones",
      },
    });
    searchInput.value = this.filter.search ?? "";
    searchInput.addEventListener("input", () => {
      this.filter.search = searchInput.value;
      this.renderMilestones();
    });

    const row = controls.createDiv({ cls: "project-forge-filter-row" });

    const projectSelect = row.createEl("select", {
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
      this.renderMilestones();
    });

    const statusSelect = row.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter by milestone status" },
    });
    statusSelect.createEl("option", { value: "all", text: "All statuses" });
    for (const status of MILESTONE_STATUSES) {
      statusSelect.createEl("option", { value: status, text: status });
    }
    statusSelect.value = this.filter.status ?? "all";
    statusSelect.addEventListener("change", () => {
      this.filter.status = statusSelect.value;
      this.renderMilestones();
    });

    this.listContainerEl = container.createDiv({
      cls: "project-forge-card",
    });
  }

  private renderMilestones(): void {
    const container = this.listContainerEl;
    if (!container) return;
    container.empty();

    const allMilestones = this.plugin.milestoneService.getAllMilestones();
    const visible = this.plugin.milestoneService.getAllMilestones(this.filter);

    if (this.countBadgeEl) {
      this.countBadgeEl.setText(
        visible.length === allMilestones.length
          ? String(allMilestones.length)
          : `${visible.length}/${allMilestones.length}`,
      );
    }

    if (visible.length === 0) {
      const empty = container.createDiv({ cls: "project-forge-empty" });
      empty.createEl("p", {
        text:
          allMilestones.length > 0
            ? "No milestones match your current filters."
            : "No milestones yet. Create one or add list items under ## Milestones in a project note.",
      });
      return;
    }

    const list = container.createDiv({
      cls: "project-forge-item-list",
      attr: { role: "list" },
    });
    for (const milestone of visible) {
      this.renderMilestoneRow(list, milestone);
    }
  }

  private renderMilestoneRow(
    parent: HTMLElement,
    milestone: MilestoneRecord,
  ): void {
    const row = parent.createDiv({
      cls: `project-forge-item-row${milestone.status === "achieved" ? " is-completed" : ""}`,
      attr: { role: "listitem" },
    });

    const left = row.createDiv({ cls: "project-forge-item-main" });
    const statusBtn = left.createEl("button", {
      cls: "project-forge-checkbox-btn",
      attr: {
        type: "button",
        "aria-label":
          milestone.status === "achieved"
            ? `Reopen milestone "${milestone.title}"`
            : `Mark milestone "${milestone.title}" achieved`,
      },
    });
    setIcon(
      statusBtn,
      milestone.status === "achieved" ? "check-circle-2" : "flag",
    );
    statusBtn.addEventListener("click", () => {
      const nextStatus =
        milestone.status === "achieved" ? "planned" : "achieved";
      void this.plugin.milestoneService.setMilestoneStatus(
        milestone.projectId,
        milestone.id,
        nextStatus,
      );
    });

    const content = left.createDiv({ cls: "project-forge-item-content" });
    content.createDiv({
      text: milestone.title,
      cls: "project-forge-item-title",
    });

    const metaRow = content.createDiv({ cls: "project-forge-badge-row" });
    const project = this.plugin.projectService.getProjectById(
      milestone.projectId,
    );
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
      text: milestone.status,
      cls: `project-forge-pill project-forge-status-${sanitizeCssToken(milestone.status)}`,
    });

    if (milestone.plannedDate) {
      metaRow.createSpan({
        text: `Planned: ${milestone.plannedDate}`,
        cls: "project-forge-badge",
      });
    }
    if (milestone.actualDate) {
      const delayed =
        milestone.plannedDate !== null &&
        compareIsoDates(milestone.actualDate, milestone.plannedDate) > 0;
      metaRow.createSpan({
        text: `Actual: ${milestone.actualDate}`,
        cls: delayed
          ? "project-forge-pill project-forge-overdue"
          : "project-forge-badge",
      });
    }

    for (const deliverable of milestone.deliverables) {
      metaRow.createSpan({
        text: `Deliverable: ${deliverable}`,
        cls: "project-forge-badge",
      });
    }

    for (const note of milestone.relatedNotes) {
      const noteBtn = metaRow.createEl("button", {
        text: `[[${note}]]`,
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      noteBtn.addEventListener("click", () => {
        void this.plugin.milestoneService.openLinkedNote(
          milestone.projectId,
          note,
        );
      });
    }

    const actions = row.createDiv({ cls: "project-forge-item-actions" });
    const editBtn = actions.createEl("button", {
      text: "Edit",
      cls: "project-forge-link-btn",
      attr: { type: "button" },
    });
    editBtn.addEventListener("click", () => {
      this.plugin.openEditMilestoneModal(milestone);
    });

    const delBtn = actions.createEl("button", {
      text: "Delete",
      cls: "project-forge-link-btn project-forge-danger-link",
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void this.plugin.milestoneService
        .deleteMilestone(milestone.projectId, milestone.id)
        .then((deleted) => {
          if (deleted) {
            new Notice(`Deleted milestone "${milestone.title}".`);
          }
        });
    });
  }
}

function sanitizeCssToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}
