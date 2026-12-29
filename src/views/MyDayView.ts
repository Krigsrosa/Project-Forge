import { ItemView, Notice, setIcon, type WorkspaceLeaf } from "obsidian";
import { DailyNoteBridge } from "../core/DailyNoteBridge";
import { buildMyDaySnapshot, type MyDayTaskItem } from "../core/MyDayEngine";
import { t } from "../i18n";
import type ProjectForgePlugin from "../main";
import { formatLocalDateToIso } from "../utils/dates";
import { runSafeAsync, sanitizeCssToken } from "./ViewHelpers";

export const PROJECT_MY_DAY_VIEW_TYPE = "project-forge-my-day-view";

/**
 * Daily & weekly execution focus view aggregating overdue tasks, tasks due
 * today, in-progress/blocked items, and this week's milestones across all projects.
 */
export class MyDayView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private readonly dailyBridge: DailyNoteBridge;
  private unsubscribeEvents: Array<() => void> = [];
  private ownerFilter = "";

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
    this.dailyBridge = new DailyNoteBridge(plugin.app);
  }

  getViewType(): string {
    return PROJECT_MY_DAY_VIEW_TYPE;
  }

  getDisplayText(): string {
    return t("myDay.title");
  }

  getIcon(): string {
    return "sun";
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => this.render()),
      this.plugin.eventBus.on("tasks:changed", () => this.render()),
      this.plugin.eventBus.on("milestones:changed", () => this.render()),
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
    container.setAttribute("aria-label", t("myDay.title"));

    const todayIso = formatLocalDateToIso(new Date());
    const projects = this.plugin.projectService.getProjects();
    const tasksByProject = new Map(
      projects.map((p) => [p.id, this.plugin.taskService.getTasksByProject(p.id)]),
    );
    const milestonesByProject = new Map(
      projects.map((p) => [
        p.id,
        this.plugin.milestoneService.getMilestonesByProject(p.id),
      ]),
    );

    const snapshot = buildMyDaySnapshot(
      projects,
      tasksByProject,
      milestonesByProject,
      todayIso,
      this.ownerFilter,
    );

    // Header
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleWrap = header.createDiv();
    titleWrap.createEl("h2", { text: `${t("myDay.title")} — ${todayIso}` });

    const actions = header.createDiv({ cls: "project-forge-toolbar" });
    const ownerInput = actions.createEl("input", {
      type: "search",
      value: this.ownerFilter,
      attr: {
        placeholder: "Filter by owner...",
        "aria-label": "Filter by owner",
      },
    });
    ownerInput.addEventListener("change", () => {
      this.ownerFilter = ownerInput.value;
      this.render();
    });

    const quickBtn = actions.createEl("button", {
      text: `+ ${t("quickCapture.title")}`,
      cls: "mod-cta",
      attr: { type: "button" },
    });
    quickBtn.addEventListener("click", () => {
      this.plugin.openQuickCaptureModal();
    });

    const dailyBtn = actions.createEl("button", {
      text: t("myDay.insertDailyNote"),
      attr: { type: "button" },
    });
    dailyBtn.addEventListener("click", () => {
      runSafeAsync(async () => {
        const file = await this.dailyBridge.insertFocusIntoDailyNote(
          snapshot,
          this.plugin.settings.dailyNotesFolder,
        );
        new Notice(`Inserted focus summary into ${file.path}`);
        await this.plugin.app.workspace.openLinkText(file.path, "", false);
      }, "Failed to insert summary into Daily Note.");
    });

    // KPI strip
    const kpiRow = container.createDiv({ cls: "project-forge-kpi-grid" });
    this.renderKpi(kpiRow, t("myDay.overdue"), snapshot.overdue.length);
    this.renderKpi(kpiRow, t("myDay.dueToday"), snapshot.dueToday.length);
    this.renderKpi(kpiRow, t("myDay.inProgress"), snapshot.inProgress.length);
    this.renderKpi(kpiRow, t("myDay.blocked"), snapshot.blocked.length);
    this.renderKpi(
      kpiRow,
      t("myDay.weeklyMilestones"),
      snapshot.weeklyMilestones.length,
    );

    const hasAny =
      snapshot.overdue.length +
        snapshot.dueToday.length +
        snapshot.inProgress.length +
        snapshot.blocked.length +
        snapshot.weeklyMilestones.length >
      0;

    if (!hasAny) {
      container.createDiv({
        text: t("myDay.empty"),
        cls: "project-forge-empty-state",
      });
      return;
    }

    this.renderTaskGroup(container, t("myDay.overdue"), snapshot.overdue, true);
    this.renderTaskGroup(container, t("myDay.dueToday"), snapshot.dueToday, false);
    this.renderTaskGroup(container, t("myDay.blocked"), snapshot.blocked, true);
    this.renderTaskGroup(
      container,
      t("myDay.inProgress"),
      snapshot.inProgress,
      false,
    );

    if (snapshot.weeklyMilestones.length > 0) {
      const card = container.createDiv({ cls: "project-forge-card" });
      card.createEl("h3", { text: t("myDay.weeklyMilestones") });
      for (const item of snapshot.weeklyMilestones) {
        const row = card.createDiv({ cls: "project-forge-item-row" });
        const info = row.createDiv({ cls: "project-forge-item-content" });
        info.createSpan({
          text: `◆ ${item.milestone.title}`,
          cls: "project-forge-item-title",
        });
        info.createSpan({
          text: ` · ${item.project.name} · ${item.effectiveDate}`,
          cls: item.isPastDue ? "project-forge-overdue" : "project-forge-muted",
        });
        const openBtn = row.createEl("button", {
          text: "Open",
          attr: { type: "button" },
        });
        openBtn.addEventListener("click", () => {
          void this.plugin.openProjectDashboard(item.project.id);
        });
      }
    }
  }

  private renderKpi(parent: HTMLElement, label: string, count: number): void {
    const kpi = parent.createDiv({ cls: "project-forge-kpi-card" });
    kpi.createDiv({ text: String(count), cls: "project-forge-kpi-value" });
    kpi.createDiv({ text: label, cls: "project-forge-kpi-label" });
  }

  private renderTaskGroup(
    parent: HTMLElement,
    title: string,
    items: readonly MyDayTaskItem[],
    highlightDanger: boolean,
  ): void {
    if (items.length === 0) return;
    const card = parent.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", { text: `${title} (${items.length})` });

    for (const item of items) {
      const row = card.createDiv({ cls: "project-forge-item-row" });

      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = item.task.status === "done";
      cb.addEventListener("change", () => {
        runSafeAsync(
          () =>
            this.plugin.taskService.toggleTaskCompletion(
              item.project.id,
              item.task.id,
            ),
          "Failed to update task.",
        );
      });

      const content = row.createDiv({ cls: "project-forge-item-content" });
      const titleEl = content.createSpan({
        text: item.task.title,
        cls: "project-forge-item-title",
      });
      titleEl.addEventListener("click", () => {
        this.plugin.openEditTaskModal(item.task);
      });

      const meta = [
        item.project.name,
        item.task.dueDate ? `due ${item.task.dueDate}` : "",
        item.task.owner ? `@${item.task.owner}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      content.createDiv({
        text: meta,
        cls: highlightDanger ? "project-forge-overdue" : "project-forge-muted",
      });

      const badges = row.createDiv({ cls: "project-forge-badge-group" });
      badges.createSpan({
        text: item.task.priority,
        cls: `project-forge-badge project-forge-priority-${sanitizeCssToken(item.task.priority)}`,
      });

      const editBtn = row.createEl("button", {
        cls: "clickable-icon",
        attr: { type: "button", "aria-label": "Edit task" },
      });
      setIcon(editBtn, "pencil");
      editBtn.addEventListener("click", () => {
        this.plugin.openEditTaskModal(item.task);
      });
    }
  }
}
