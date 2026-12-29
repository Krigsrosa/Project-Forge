import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import {
  buildWbsTree,
  computeBaselineSummary,
  computeProjectHealthReport,
  computeRiskScore,
  computeWorkloadSummary,
  getRiskSeverity,
} from "../core/AdvancedPmEngine";
import type ProjectForgePlugin from "../main";
import {
  ISSUE_STATUSES,
  RISK_STATUSES,
  type ProjectRecord,
  type ProjectReportType,
} from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export const PROJECT_ADVANCED_PM_VIEW_TYPE = "project-forge-advanced-pm";
export const PROJECT_ADVANCED_PM_ICON = "shield-alert";

export type AdvancedPmTab =
  "health" | "wbs" | "risks" | "issues" | "changelog" | "reports";

export interface AdvancedPmViewState extends Record<string, unknown> {
  projectId?: string;
  tab?: AdvancedPmTab;
}

/**
 * Phase 7 Project Control Center providing:
 * - Multi-dimensional Project Health Indicators, Workload Estimation & Custom Fields
 * - Hierarchical Work Breakdown Structure (WBS) & Schedule Baseline Tracking
 * - Risk Register (ID, description, probability, impact, score, mitigation, owner, status)
 * - Issue Tracking
 * - Change Log
 * - Markdown Report Generation & Vault Export (Status, Milestones, Overdue, Risks, Completion)
 */
export class AdvancedPmView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private selectedProjectId: string | null = null;
  private activeTab: AdvancedPmTab = "health";
  private riskStatusFilter = "all";
  private issueStatusFilter = "all";

  // Report controls
  private selectedReportType: ProjectReportType = "status";
  private reportScope: "project" | "portfolio" = "project";

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_ADVANCED_PM_VIEW_TYPE;
  }

  getDisplayText(): string {
    const project = this.getActiveProject();
    return project ? `Control: ${project.name}` : "Project Control";
  }

  getIcon(): string {
    return PROJECT_ADVANCED_PM_ICON;
  }

  getState(): AdvancedPmViewState {
    return {
      projectId: this.selectedProjectId ?? undefined,
      tab: this.activeTab,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as AdvancedPmViewState;
      if (typeof s.projectId === "string") {
        this.selectedProjectId = s.projectId;
      }
      if (
        s.tab === "health" ||
        s.tab === "wbs" ||
        s.tab === "risks" ||
        s.tab === "issues" ||
        s.tab === "changelog" ||
        s.tab === "reports"
      ) {
        this.activeTab = s.tab;
      }
    }
    await super.setState(state, result);
    this.render();
  }

  setProjectId(projectId: string | null, tab?: AdvancedPmTab): void {
    this.selectedProjectId = projectId;
    if (tab) {
      this.activeTab = tab;
    }
    this.render();
  }

  setActiveTab(tab: AdvancedPmTab): void {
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
      if (match) return match;
    }
    const projects = this.plugin.projectService.getProjects();
    return projects[0] ?? null;
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.addClass("project-forge-advanced-pm");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Control Center");

    const allProjects = this.plugin.projectService.getProjects();
    const project = this.getActiveProject();
    const todayIso = formatLocalDateToIso(new Date());

    this.renderHeader(container, allProjects, project);

    if (!project) {
      const empty = container.createDiv({ cls: "project-forge-empty-state" });
      empty.createEl("h3", { text: "No projects indexed yet" });
      empty.createEl("p", {
        text: "Create a project first to manage WBS, baselines, risks, issues, change logs, and reports.",
      });
      return;
    }

    this.selectedProjectId = project.id;

    const tasks = this.plugin.taskService.getTasksForProject(project.id);
    const milestones = this.plugin.milestoneService.getMilestonesForProject(
      project.id,
    );
    const risks = this.plugin.advancedPmService.getRisksForProject(project.id);
    const issues = this.plugin.advancedPmService.getIssuesForProject(
      project.id,
    );
    const changeLog = this.plugin.advancedPmService.getChangeLogForProject(
      project.id,
    );

    const openRisks = risks.filter((r) => r.status !== "closed").length;
    const openIssues = issues.filter(
      (i) => i.status !== "resolved" && i.status !== "closed",
    ).length;

    this.renderTabs(
      container,
      tasks.length,
      openRisks,
      openIssues,
      changeLog.length,
    );

    switch (this.activeTab) {
      case "health":
        this.renderHealthWorkloadTab(
          container,
          project,
          tasks,
          milestones,
          risks,
          issues,
          todayIso,
        );
        break;
      case "wbs":
        this.renderWbsBaselineTab(container, project, tasks);
        break;
      case "risks":
        this.renderRisksTab(container, project, risks);
        break;
      case "issues":
        this.renderIssuesTab(container, project, issues);
        break;
      case "changelog":
        this.renderChangeLogTab(container, project, changeLog);
        break;
      case "reports":
        this.renderReportsTab(container, project, todayIso);
        break;
    }
  }

  private renderHeader(
    container: HTMLElement,
    allProjects: readonly ProjectRecord[],
    activeProject: ProjectRecord | null,
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });

    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_ADVANCED_PM_ICON);

    const headingWrap = titleGroup.createDiv();
    headingWrap.createEl("h2", {
      text: activeProject
        ? `Project Control: ${activeProject.name}`
        : "Project Control",
      cls: "project-forge-title",
    });
    headingWrap.createEl("p", {
      text: "WBS hierarchy, baselines, Risk Register, Issues, Change Log, Health & Workload, and Markdown Reports.",
      cls: "project-forge-subtitle",
    });

    const bar = container.createDiv({ cls: "project-forge-dashboard-bar" });
    const switcher = bar.createDiv({ cls: "project-forge-switcher" });
    switcher.createEl("label", {
      text: "Project",
      cls: "project-forge-meta-label",
      attr: { for: "pf-adv-project-select" },
    });
    const select = switcher.createEl("select", {
      cls: "dropdown",
      attr: { id: "pf-adv-project-select" },
    });
    if (allProjects.length === 0) {
      select.createEl("option", { value: "", text: "No projects" });
      select.disabled = true;
    } else {
      for (const p of allProjects) {
        select.createEl("option", { value: p.id, text: p.name });
      }
      select.value = activeProject?.id ?? allProjects[0]!.id;
      select.addEventListener("change", () => {
        this.selectedProjectId = select.value;
        this.render();
      });
    }

    const actions = bar.createDiv({ cls: "project-forge-action-row" });
    if (activeProject) {
      const dashBtn = actions.createEl("button", {
        text: "Dashboard",
        attr: { type: "button" },
      });
      dashBtn.addEventListener("click", () => {
        void this.plugin.openProjectDashboard(activeProject.id);
      });

      const ganttBtn = actions.createEl("button", {
        text: "Gantt",
        attr: { type: "button" },
      });
      ganttBtn.addEventListener("click", () => {
        void this.plugin.openGanttView(activeProject.id);
      });

      const portBtn = actions.createEl("button", {
        text: "Portfolio",
        attr: { type: "button" },
      });
      portBtn.addEventListener("click", () => {
        void this.plugin.openPortfolioView();
      });
    }
  }

  private renderTabs(
    container: HTMLElement,
    taskCount: number,
    openRisks: number,
    openIssues: number,
    changeCount: number,
  ): void {
    const tabBar = container.createDiv({
      cls: "project-forge-tabs",
      attr: { role: "tablist", "aria-label": "Project control sections" },
    });

    const tabs: Array<{ id: AdvancedPmTab; label: string }> = [
      { id: "health", label: "Health & Workload" },
      { id: "wbs", label: `WBS & Baselines (${taskCount})` },
      { id: "risks", label: `Risks (${openRisks})` },
      { id: "issues", label: `Issues (${openIssues})` },
      { id: "changelog", label: `Change Log (${changeCount})` },
      { id: "reports", label: "Reports" },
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

  // --------------------------------------------------------------------------
  // Tab 1: Health, Workload & Custom YAML Fields
  // --------------------------------------------------------------------------

  private renderHealthWorkloadTab(
    container: HTMLElement,
    project: ProjectRecord,
    tasks: ReturnType<ProjectForgePlugin["taskService"]["getTasksForProject"]>,
    milestones: ReturnType<
      ProjectForgePlugin["milestoneService"]["getMilestonesForProject"]
    >,
    risks: ReturnType<
      ProjectForgePlugin["advancedPmService"]["getRisksForProject"]
    >,
    issues: ReturnType<
      ProjectForgePlugin["advancedPmService"]["getIssuesForProject"]
    >,
    todayIso: string,
  ): void {
    const health = computeProjectHealthReport(
      project,
      tasks,
      milestones,
      risks,
      issues,
      todayIso,
    );
    const workload = computeWorkloadSummary(tasks, todayIso);

    // Health Card
    const healthCard = container.createDiv({ cls: "project-forge-card" });
    const hTop = healthCard.createDiv({
      cls: "project-forge-portfolio-card-top",
    });
    hTop.createEl("h3", {
      text: `Project health score: ${health.score}/100`,
      cls: "project-forge-section-title",
    });
    hTop.createSpan({
      text: health.level.toUpperCase(),
      cls: `project-forge-badge project-forge-health-level is-level-${health.level}`,
    });

    const dimGrid = healthCard.createDiv({
      cls: "project-forge-health-dim-grid",
    });
    for (const dim of Object.values(health.dimensions)) {
      const box = dimGrid.createDiv({
        cls: `project-forge-health-dim-card is-level-${dim.level}`,
      });
      box.createDiv({ text: dim.label, cls: "project-forge-stat-label" });
      box.createDiv({ text: dim.level, cls: "project-forge-health-dim-level" });
      box.createDiv({ text: dim.summary, cls: "project-forge-hint" });
    }

    const reasonList = healthCard.createEl("ul", {
      cls: "project-forge-health-reasons",
    });
    for (const reason of health.reasons) {
      reasonList.createEl("li", { text: reason });
    }

    // Workload Card
    const wlCard = container.createDiv({ cls: "project-forge-card" });
    wlCard.createEl("h3", {
      text: "Workload estimation",
      cls: "project-forge-section-title",
    });
    const stats = wlCard.createDiv({ cls: "project-forge-stat-row" });
    this.addStat(stats, "Estimated", `${workload.totalEstimatedHours}h`);
    this.addStat(stats, "Actual", `${workload.totalActualHours}h`);
    this.addStat(stats, "Remaining", `${workload.remainingEstimatedHours}h`);
    this.addStat(
      stats,
      "Variance",
      `${workload.varianceHours >= 0 ? "+" : ""}${workload.varianceHours}h`,
      workload.varianceHours > 0 ? "is-warning" : "",
    );
    this.addStat(
      stats,
      "Unestimated open",
      String(workload.unestimatedOpenTasks),
    );

    if (workload.byOwner.length > 0) {
      const wrap = wlCard.createDiv({ cls: "project-forge-table-wrap" });
      const table = wrap.createEl("table", {
        cls: "project-forge-comparison-table",
      });
      const head = table.createEl("thead").createEl("tr");
      for (const h of [
        "Owner",
        "Total tasks",
        "Open",
        "Overdue",
        "Est. (h)",
        "Actual (h)",
        "Remaining (h)",
      ]) {
        head.createEl("th", { text: h });
      }
      const tbody = table.createEl("tbody");
      for (const row of workload.byOwner) {
        const tr = tbody.createEl("tr");
        tr.createEl("td", { text: row.owner });
        tr.createEl("td", { text: String(row.totalTasks) });
        tr.createEl("td", { text: String(row.openTasks) });
        const ovTd = tr.createEl("td", { text: String(row.overdueTasks) });
        if (row.overdueTasks > 0) ovTd.addClass("project-forge-text-danger");
        tr.createEl("td", { text: `${row.estimatedHours}h` });
        tr.createEl("td", { text: `${row.actualHours}h` });
        tr.createEl("td", { text: `${row.remainingHours}h` });
      }
    }

    // Custom YAML Fields Editor
    this.renderCustomFieldsCard(container, project);
  }

  private renderCustomFieldsCard(
    container: HTMLElement,
    project: ProjectRecord,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Custom YAML fields",
      cls: "project-forge-section-title",
    });
    card.createEl("p", {
      text: "Store custom project metadata (e.g. budget, sponsor, department) directly in YAML frontmatter without affecting core properties.",
      cls: "project-forge-hint",
    });

    const entries = Object.entries(project.customProperties);
    if (entries.length > 0) {
      const wrap = card.createDiv({ cls: "project-forge-table-wrap" });
      const table = wrap.createEl("table", {
        cls: "project-forge-comparison-table",
      });
      const head = table.createEl("thead").createEl("tr");
      head.createEl("th", { text: "Key" });
      head.createEl("th", { text: "Value" });
      head.createEl("th", { text: "Action" });
      const tbody = table.createEl("tbody");

      for (const [key, val] of entries) {
        const tr = tbody.createEl("tr");
        tr.createEl("td", { text: key });
        tr.createEl("td", {
          text:
            typeof val === "object" && val !== null
              ? JSON.stringify(val)
              : String(val ?? ""),
        });
        const actTd = tr.createEl("td");
        const delBtn = actTd.createEl("button", {
          text: "Remove",
          cls: "project-forge-link-btn project-forge-danger-link",
          attr: { type: "button" },
        });
        delBtn.addEventListener("click", () => {
          void this.plugin.advancedPmService
            .deleteCustomField(project.id, key)
            .then(() => new Notice(`Removed custom field "${key}".`))
            .catch(
              (e) =>
                new Notice(
                  e instanceof Error ? e.message : "Could not remove field.",
                ),
            );
        });
      }
    }

    // Inline Add/Update Custom Field form
    const form = card.createDiv({ cls: "project-forge-inline-form" });
    const keyInput = form.createEl("input", {
      attr: {
        type: "text",
        placeholder: "Field key (e.g. budget)",
        "aria-label": "Custom YAML key",
      },
    });
    const valInput = form.createEl("input", {
      attr: {
        type: "text",
        placeholder: "Value (text, number, true/false)",
        "aria-label": "Custom YAML value",
      },
    });
    const saveBtn = form.createEl("button", {
      text: "Set field",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      void this.plugin.advancedPmService
        .setCustomField(project.id, keyInput.value, valInput.value)
        .then(() => {
          new Notice(`Saved custom field "${keyInput.value.trim()}".`);
        })
        .catch((e) => {
          new Notice(e instanceof Error ? e.message : "Invalid custom field.");
        });
    });
  }

  // --------------------------------------------------------------------------
  // Tab 2: Work Breakdown Structure (WBS) & Baseline Tracking
  // --------------------------------------------------------------------------

  private renderWbsBaselineTab(
    container: HTMLElement,
    project: ProjectRecord,
    tasks: ReturnType<ProjectForgePlugin["taskService"]["getTasksForProject"]>,
  ): void {
    const baseline = computeBaselineSummary(tasks);
    const { flat: wbs } = buildWbsTree(tasks);

    const barCard = container.createDiv({ cls: "project-forge-card" });
    const topRow = barCard.createDiv({
      cls: "project-forge-portfolio-timeline-toolbar",
    });
    topRow.createEl("h3", {
      text: "Work Breakdown Structure & Baselines",
      cls: "project-forge-section-title",
    });

    const actions = topRow.createDiv({ cls: "project-forge-action-row" });
    const addRootBtn = actions.createEl("button", {
      text: "+ Root task",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addRootBtn.addEventListener("click", () => {
      this.plugin.openNewTaskModal(project.id);
    });

    const captureBtn = actions.createEl("button", {
      text: "Capture baseline",
      attr: { type: "button" },
    });
    captureBtn.addEventListener("click", () => {
      void this.plugin.advancedPmService
        .captureProjectBaseline(project.id)
        .then((count) => {
          if (count === 0) {
            new Notice("No dated tasks found to baseline.");
          } else {
            new Notice(`Captured baseline for ${count} task(s).`);
          }
        })
        .catch((e) => {
          new Notice(
            e instanceof Error ? e.message : "Could not capture baseline.",
          );
        });
    });

    const stats = barCard.createDiv({ cls: "project-forge-stat-row" });
    this.addStat(stats, "Baselined tasks", String(baseline.baselinedTasks));
    this.addStat(stats, "On baseline", String(baseline.onBaselineCount));
    this.addStat(stats, "Ahead", String(baseline.aheadCount));
    this.addStat(
      stats,
      "Slipped",
      String(baseline.slippedCount),
      baseline.slippedCount > 0 ? "is-danger" : "",
    );
    this.addStat(
      stats,
      "Avg variance",
      baseline.averageVarianceDays !== null
        ? `${baseline.averageVarianceDays >= 0 ? "+" : ""}${baseline.averageVarianceDays}d`
        : "—",
    );

    const wbsCard = container.createDiv({ cls: "project-forge-card" });
    if (wbs.length === 0) {
      wbsCard.createEl("p", {
        text: "No tasks yet. Create root tasks and nest child tasks to build your WBS.",
        cls: "project-forge-hint",
      });
      return;
    }

    const wrap = wbsCard.createDiv({ cls: "project-forge-table-wrap" });
    const table = wrap.createEl("table", {
      cls: "project-forge-comparison-table",
    });
    const head = table.createEl("thead").createEl("tr");
    for (const h of [
      "WBS",
      "Task",
      "Status",
      "Roll-up progress",
      "Est. / Actual",
      "Current dates",
      "Baseline dates",
      "Variance",
      "Actions",
    ]) {
      head.createEl("th", { text: h });
    }

    const tbody = table.createEl("tbody");
    for (const node of wbs) {
      const tr = tbody.createEl("tr");
      tr.createEl("td", {
        text: node.wbsCode,
        cls: "project-forge-wbs-code",
      });

      const titleTd = tr.createEl("td");
      titleTd.style.paddingLeft = `${10 + node.depth * 18}px`;
      const titleBtn = titleTd.createEl("button", {
        text: node.task.title,
        cls: `project-forge-link-btn${node.children.length > 0 ? " project-forge-wbs-parent" : ""}`,
        attr: { type: "button" },
      });
      titleBtn.addEventListener("click", () => {
        this.plugin.openEditTaskModal(node.task);
      });

      tr.createEl("td", { text: node.task.status });
      tr.createEl("td", { text: `${node.rolledUpProgress}%` });
      tr.createEl("td", {
        text:
          node.rolledUpEstimatedHours > 0 || node.rolledUpActualHours > 0
            ? `${node.rolledUpEstimatedHours}h / ${node.rolledUpActualHours}h`
            : "—",
      });
      tr.createEl("td", {
        text:
          node.task.startDate || node.task.dueDate
            ? `${node.task.startDate ?? "?"} → ${node.task.dueDate ?? "?"}`
            : "—",
      });
      tr.createEl("td", {
        text:
          node.task.baselineStartDate || node.task.baselineDueDate
            ? `${node.task.baselineStartDate ?? "?"} → ${node.task.baselineDueDate ?? "?"}`
            : "—",
      });

      const varTd = tr.createEl("td");
      if (node.baselineVarianceDays !== null) {
        const label =
          node.baselineVarianceDays === 0
            ? "On baseline"
            : node.baselineVarianceDays > 0
              ? `+${node.baselineVarianceDays}d`
              : `${node.baselineVarianceDays}d`;
        varTd.createSpan({
          text: label,
          cls: `project-forge-badge${node.baselineVarianceDays > 0 ? " is-danger" : ""}`,
        });
      } else {
        varTd.setText("—");
      }

      const actTd = tr.createEl("td");
      const childBtn = actTd.createEl("button", {
        text: "+ Child",
        cls: "project-forge-compact-btn",
        attr: { type: "button" },
      });
      childBtn.addEventListener("click", () => {
        this.plugin.openNewTaskModal(project.id, {
          initialParentTaskId: node.task.id,
        });
      });
    }
  }

  // --------------------------------------------------------------------------
  // Tab 3: Risk Register
  // --------------------------------------------------------------------------

  private renderRisksTab(
    container: HTMLElement,
    project: ProjectRecord,
    risks: ReturnType<
      ProjectForgePlugin["advancedPmService"]["getRisksForProject"]
    >,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const top = card.createDiv({
      cls: "project-forge-portfolio-timeline-toolbar",
    });
    top.createEl("h3", {
      text: `Risk Register (${risks.length})`,
      cls: "project-forge-section-title",
    });

    const controls = top.createDiv({ cls: "project-forge-action-row" });
    const statusSel = controls.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter risks by status" },
    });
    statusSel.createEl("option", { value: "all", text: "All statuses" });
    for (const st of RISK_STATUSES) {
      statusSel.createEl("option", { value: st, text: st });
    }
    statusSel.value = this.riskStatusFilter;
    statusSel.addEventListener("change", () => {
      this.riskStatusFilter = statusSel.value;
      this.render();
    });

    const addBtn = controls.createEl("button", {
      text: "+ Add risk",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewRiskModal(project.id);
    });

    const filtered =
      this.riskStatusFilter === "all"
        ? risks
        : risks.filter((r) => r.status === this.riskStatusFilter);

    if (filtered.length === 0) {
      card.createEl("p", {
        text: "No risks recorded for this filter. Risks persist under `## Risks` in the project Markdown note.",
        cls: "project-forge-hint",
      });
      return;
    }

    const wrap = card.createDiv({ cls: "project-forge-table-wrap" });
    const table = wrap.createEl("table", {
      cls: "project-forge-comparison-table",
    });
    const head = table.createEl("thead").createEl("tr");
    for (const h of [
      "ID",
      "Description",
      "Prob.",
      "Impact",
      "Score",
      "Mitigation",
      "Owner",
      "Status",
      "Actions",
    ]) {
      head.createEl("th", { text: h });
    }

    const tbody = table.createEl("tbody");
    const sorted = [...filtered].sort(
      (a, b) =>
        computeRiskScore(b.probability, b.impact) -
        computeRiskScore(a.probability, a.impact),
    );
    for (const risk of sorted) {
      const score = computeRiskScore(risk.probability, risk.impact);
      const severity = getRiskSeverity(score);
      const tr = tbody.createEl("tr");
      tr.createEl("td", { text: risk.id });
      tr.createEl("td", { text: risk.description });
      tr.createEl("td", { text: risk.probability });
      tr.createEl("td", { text: risk.impact });

      const scoreTd = tr.createEl("td");
      scoreTd.createSpan({
        text: `${score} (${severity})`,
        cls: `project-forge-badge${severity === "critical" || severity === "high" ? " is-danger" : ""}`,
      });

      tr.createEl("td", { text: risk.mitigation || "—" });
      tr.createEl("td", { text: risk.owner || "—" });
      tr.createEl("td", { text: risk.status });

      const actTd = tr.createEl("td");
      const editBtn = actTd.createEl("button", {
        text: "Edit",
        cls: "project-forge-compact-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditRiskModal(risk);
      });

      const delBtn = actTd.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.advancedPmService.deleteRisk(project.id, risk.id);
      });
    }
  }

  // --------------------------------------------------------------------------
  // Tab 4: Issue Tracking
  // --------------------------------------------------------------------------

  private renderIssuesTab(
    container: HTMLElement,
    project: ProjectRecord,
    issues: ReturnType<
      ProjectForgePlugin["advancedPmService"]["getIssuesForProject"]
    >,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const top = card.createDiv({
      cls: "project-forge-portfolio-timeline-toolbar",
    });
    top.createEl("h3", {
      text: `Issues (${issues.length})`,
      cls: "project-forge-section-title",
    });

    const controls = top.createDiv({ cls: "project-forge-action-row" });
    const statusSel = controls.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Filter issues by status" },
    });
    statusSel.createEl("option", { value: "all", text: "All statuses" });
    for (const st of ISSUE_STATUSES) {
      statusSel.createEl("option", { value: st, text: st });
    }
    statusSel.value = this.issueStatusFilter;
    statusSel.addEventListener("change", () => {
      this.issueStatusFilter = statusSel.value;
      this.render();
    });

    const addBtn = controls.createEl("button", {
      text: "+ Log issue",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewIssueModal(project.id);
    });

    const filtered =
      this.issueStatusFilter === "all"
        ? issues
        : issues.filter((i) => i.status === this.issueStatusFilter);

    if (filtered.length === 0) {
      card.createEl("p", {
        text: "No issues logged for this filter. Issues persist under `## Issues` in the project Markdown note.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createDiv({ cls: "project-forge-alert-list" });
    for (const issue of filtered) {
      const row = list.createDiv({
        cls: `project-forge-alert-row${issue.severity === "critical" || issue.severity === "high" ? " is-danger" : ""}`,
      });
      const main = row.createDiv({ cls: "project-forge-alert-main" });
      main.createDiv({ text: issue.title, cls: "project-forge-alert-title" });
      if (issue.description) {
        main.createDiv({ text: issue.description, cls: "project-forge-hint" });
      }
      const meta = main.createDiv({ cls: "project-forge-alert-meta" });
      meta.createSpan({ text: issue.id });
      meta.createSpan({
        text: issue.severity,
        cls: `project-forge-badge${issue.severity === "critical" || issue.severity === "high" ? " is-danger" : ""}`,
      });
      meta.createSpan({ text: issue.status, cls: "project-forge-badge" });
      if (issue.owner) meta.createSpan({ text: `Owner: ${issue.owner}` });
      if (issue.reportedDate)
        meta.createSpan({ text: `Reported: ${issue.reportedDate}` });
      if (issue.resolvedDate)
        meta.createSpan({ text: `Resolved: ${issue.resolvedDate}` });

      if (issue.status !== "resolved" && issue.status !== "closed") {
        const resolveBtn = row.createEl("button", {
          text: "Resolve",
          cls: "project-forge-compact-btn",
          attr: { type: "button" },
        });
        resolveBtn.addEventListener("click", () => {
          void this.plugin.advancedPmService.updateIssue(project.id, issue.id, {
            status: "resolved",
          });
        });
      }

      const editBtn = row.createEl("button", {
        text: "Edit",
        cls: "project-forge-compact-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditIssueModal(issue);
      });

      const delBtn = row.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.advancedPmService.deleteIssue(project.id, issue.id);
      });
    }
  }

  // --------------------------------------------------------------------------
  // Tab 5: Change Log
  // --------------------------------------------------------------------------

  private renderChangeLogTab(
    container: HTMLElement,
    project: ProjectRecord,
    changeLog: ReturnType<
      ProjectForgePlugin["advancedPmService"]["getChangeLogForProject"]
    >,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    const top = card.createDiv({
      cls: "project-forge-portfolio-timeline-toolbar",
    });
    top.createEl("h3", {
      text: `Change Log (${changeLog.length})`,
      cls: "project-forge-section-title",
    });

    const addBtn = top.createEl("button", {
      text: "+ Record change",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewChangeLogModal(project.id);
    });

    if (changeLog.length === 0) {
      card.createEl("p", {
        text: "No change log entries yet. Capturing a baseline or recording scope/schedule changes writes entries under `## Change Log`.",
        cls: "project-forge-hint",
      });
      return;
    }

    const list = card.createDiv({ cls: "project-forge-alert-list" });
    const ordered = [...changeLog].reverse();
    for (const entry of ordered) {
      const row = list.createDiv({ cls: "project-forge-alert-row" });
      const main = row.createDiv({ cls: "project-forge-alert-main" });
      main.createDiv({
        text: entry.summary,
        cls: "project-forge-alert-title",
      });
      const meta = main.createDiv({ cls: "project-forge-alert-meta" });
      meta.createSpan({ text: entry.date || "Undated" });
      meta.createSpan({ text: entry.category, cls: "project-forge-badge" });
      if (entry.author) meta.createSpan({ text: `By ${entry.author}` });
      if (entry.impact) meta.createSpan({ text: `Impact: ${entry.impact}` });

      const delBtn = row.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.advancedPmService.deleteChangeLogEntry(
          project.id,
          entry.id,
        );
      });
    }
  }

  // --------------------------------------------------------------------------
  // Tab 6: Markdown Reports & Export
  // --------------------------------------------------------------------------

  private renderReportsTab(
    container: HTMLElement,
    project: ProjectRecord,
    todayIso: string,
  ): void {
    const card = container.createDiv({ cls: "project-forge-card" });
    card.createEl("h3", {
      text: "Project reports (Markdown export)",
      cls: "project-forge-section-title",
    });

    const controls = card.createDiv({
      cls: "project-forge-portfolio-filter-row",
    });

    const typeSel = controls.createEl("select", {
      cls: "dropdown project-forge-select",
      attr: { "aria-label": "Report type" },
    });
    const reportOptions: Array<{ value: ProjectReportType; label: string }> = [
      { value: "status", label: "Project status report" },
      { value: "milestones", label: "Milestone report" },
      { value: "overdue", label: "Overdue task report" },
      { value: "risks", label: "Risk summary report" },
      { value: "completion", label: "Project completion summary" },
    ];
    for (const opt of reportOptions) {
      typeSel.createEl("option", { value: opt.value, text: opt.label });
    }
    typeSel.value = this.selectedReportType;
    typeSel.addEventListener("change", () => {
      this.selectedReportType = typeSel.value as ProjectReportType;
      if (
        this.selectedReportType === "status" ||
        this.selectedReportType === "completion"
      ) {
        this.reportScope = "project";
      }
      this.render();
    });

    const supportsPortfolio =
      this.selectedReportType === "milestones" ||
      this.selectedReportType === "overdue" ||
      this.selectedReportType === "risks";

    if (supportsPortfolio) {
      const scopeSel = controls.createEl("select", {
        cls: "dropdown project-forge-select",
        attr: { "aria-label": "Report scope" },
      });
      scopeSel.createEl("option", {
        value: "project",
        text: `Scope: ${project.name}`,
      });
      scopeSel.createEl("option", {
        value: "portfolio",
        text: "Scope: Entire portfolio",
      });
      scopeSel.value = this.reportScope;
      scopeSel.addEventListener("change", () => {
        this.reportScope = scopeSel.value as "project" | "portfolio";
        this.render();
      });
    }

    const scopeArg =
      supportsPortfolio && this.reportScope === "portfolio"
        ? {}
        : { projectId: project.id };

    const generated = this.plugin.advancedPmService.generateReportMarkdown(
      this.selectedReportType,
      scopeArg,
      todayIso,
    );

    const exportBtn = controls.createEl("button", {
      text: "Export to Markdown note",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    exportBtn.addEventListener("click", () => {
      void this.plugin.advancedPmService
        .exportReportToVault(this.selectedReportType, scopeArg, todayIso)
        .then((path) => {
          new Notice(`Exported report to "${path}".`);
        })
        .catch((e) => {
          new Notice(
            e instanceof Error ? e.message : "Could not export report.",
          );
        });
    });

    const copyBtn = controls.createEl("button", {
      text: "Copy Markdown",
      attr: { type: "button" },
    });
    copyBtn.addEventListener("click", () => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard
          .writeText(generated.markdown)
          .then(() => new Notice("Copied Markdown report to clipboard."))
          .catch(() => new Notice("Clipboard unavailable."));
      } else {
        new Notice("Clipboard unavailable.");
      }
    });

    card.createEl("p", {
      text: `Suggested filename: ${generated.title}.md`,
      cls: "project-forge-hint",
    });

    const pre = card.createEl("pre", {
      cls: "project-forge-report-preview",
    });
    pre.createEl("code", { text: generated.markdown });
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
